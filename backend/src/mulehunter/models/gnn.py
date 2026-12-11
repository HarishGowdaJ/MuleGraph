"""E3 (GraphSAGE / GATv2) and E4 (temporal GNN) in plain PyTorch (no PyG): full-batch on CPU, seeded, focal loss.

Nodes are accounts; node features are the 30 leakage-free features at the snapshot time (log-scaled, standardised with train statistics); edges are the
transfers visible at that time (so no future information). E4 encodes four snapshots (t-72h, t-48h, t-24h, t) with a shared GraphSAGE encoder and
reads the sequence with a GRU. These are small research baselines, not tuned production models.
"""
from __future__ import annotations

import numpy as np
import torch
import torch.nn as nn
import torch.nn.functional as Fn
from sklearn.metrics import average_precision_score

from ..graph.features import FeatureTable
from ..graph.index import GraphIndex

HOUR = 3_600_000


class Snap:
    def __init__(self, x: torch.Tensor, src: torch.Tensor, dst: torch.Tensor):
        self.x, self.src, self.dst, self.n = x, src, dst, x.shape[0]


def build_snap(ix: GraphIndex, ids_idx: dict[str, int], ft: FeatureTable, t: int, mu: np.ndarray, sd: np.ndarray, cache: dict) -> Snap:
    if "edges" not in cache:
        cache["edges"] = (np.array([ids_idx[a] for a in ix.src]), np.array([ids_idx[a] for a in ix.dst]), np.array(ix.ms))
    s, d, ms = cache["edges"]
    m = ms <= t
    x = np.sign(ft.data) * np.log1p(np.abs(ft.data))
    return Snap(torch.tensor((x - mu) / sd, dtype=torch.float32), torch.tensor(s[m], dtype=torch.long), torch.tensor(d[m], dtype=torch.long))


def _mean_agg(h: torch.Tensor, frm: torch.Tensor, to: torch.Tensor, n: int) -> torch.Tensor:
    out = torch.zeros(n, h.shape[1]).index_add_(0, to, h[frm])
    deg = torch.zeros(n).index_add_(0, to, torch.ones(len(to))).clamp(min=1).unsqueeze(1)
    return out / deg


class SageLayer(nn.Module):
    def __init__(self, i: int, o: int):
        super().__init__()
        self.ws, self.wi, self.wo = nn.Linear(i, o), nn.Linear(i, o, bias=False), nn.Linear(i, o, bias=False)

    def forward(self, h: torch.Tensor, g: Snap) -> torch.Tensor:
        return Fn.relu(self.ws(h) + self.wi(_mean_agg(h, g.src, g.dst, g.n)) + self.wo(_mean_agg(h, g.dst, g.src, g.n)))


class GatV2Layer(nn.Module):
    """Single-head GATv2 over bidirectional edges plus self loops (attention a^T LeakyReLU(Wl h_i + Wr h_j))."""
    def __init__(self, i: int, o: int):
        super().__init__()
        self.wl, self.wr, self.a, self.res = nn.Linear(i, o), nn.Linear(i, o, bias=False), nn.Parameter(torch.randn(o) * 0.1), nn.Linear(i, o)

    def forward(self, h: torch.Tensor, g: Snap) -> torch.Tensor:
        loops = torch.arange(g.n)
        tgt, srcn = torch.cat([g.dst, g.src, loops]), torch.cat([g.src, g.dst, loops])
        hl, hr = self.wl(h), self.wr(h)
        e = (Fn.leaky_relu(hl[tgt] + hr[srcn], 0.2) * self.a).sum(1)
        mx = torch.full((g.n,), -1e30).scatter_reduce(0, tgt, e, "amax", include_self=True)
        w = torch.exp(e - mx[tgt])
        den = torch.zeros(g.n).index_add_(0, tgt, w).clamp(min=1e-12)
        out = torch.zeros(g.n, hr.shape[1]).index_add_(0, tgt, (w / den[tgt]).unsqueeze(1) * hr[srcn])
        return Fn.relu(out + self.res(h))


class Static(nn.Module):
    def __init__(self, d: int, kind: str, hid: int = 32):
        super().__init__()
        L = SageLayer if kind == "sage" else GatV2Layer
        self.l1, self.l2, self.out, self.drop = L(d, hid), L(hid, hid), nn.Linear(hid, 1), nn.Dropout(0.2)

    def forward(self, snaps: list[Snap]) -> torch.Tensor:
        g = snaps[-1]
        return self.out(self.drop(self.l2(self.drop(self.l1(g.x, g)), g))).squeeze(1)


class Temporal(nn.Module):
    def __init__(self, d: int, hid: int = 32):
        super().__init__()
        self.l1, self.l2, self.gru, self.out, self.drop = SageLayer(d, hid), SageLayer(hid, hid), nn.GRU(hid, hid, batch_first=True), nn.Linear(hid, 1), nn.Dropout(0.2)

    def forward(self, snaps: list[Snap]) -> torch.Tensor:
        hs = [self.l2(self.drop(self.l1(g.x, g)), g) for g in snaps]
        _, last = self.gru(torch.stack(hs, dim=1))
        return self.out(self.drop(last[0])).squeeze(1)


def _focal(logit: torch.Tensor, y: torch.Tensor, alpha: float = 0.85, gamma: float = 2.0) -> torch.Tensor:
    p = torch.sigmoid(logit)
    pt = torch.where(y == 1, p, 1 - p).clamp(1e-6, 1)
    at = torch.where(y == 1, torch.tensor(alpha), torch.tensor(1 - alpha))
    return (-at * (1 - pt) ** gamma * torch.log(pt)).mean()


def train_gnn(kind: str, d: int, train: tuple[list[Snap], list[int], np.ndarray], val: tuple[list[Snap], list[int], np.ndarray], seed: int = 42, epochs: int = 200) -> nn.Module:
    """Returns the model at the epoch with the best validation average precision (checked every 10 epochs)."""
    torch.manual_seed(seed)
    np.random.seed(seed)
    model = Temporal(d) if kind == "temporal" else Static(d, kind)
    opt = torch.optim.Adam(model.parameters(), lr=0.01, weight_decay=5e-4)
    (tsn, trows, ty), (vsn, vrows, vy) = train, val
    ty_t = torch.tensor(ty, dtype=torch.float32)
    best, best_state = -1.0, None
    for ep in range(epochs):
        model.train()
        opt.zero_grad()
        loss = _focal(model(tsn)[trows], ty_t)
        loss.backward()
        opt.step()
        if ep % 10 == 9 or ep == epochs - 1:
            model.eval()
            with torch.no_grad():
                ap = average_precision_score(vy, torch.sigmoid(model(vsn)[vrows]).numpy()) if vy.sum() else 0.0
            if ap > best:
                best, best_state = ap, {k: v.clone() for k, v in model.state_dict().items()}
    model.load_state_dict(best_state)
    model.eval()
    return model


def predict(model: nn.Module, snaps: list[Snap], rows: list[int]) -> np.ndarray:
    model.eval()
    with torch.no_grad():
        return torch.sigmoid(model(snaps)[rows]).numpy()
