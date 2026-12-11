"""Generate light-theme overrides from the dark stylesheets.

    python3 scripts/make_light_theme.py      (run from web/; rewrites src/styles/theme-light.generated.css)

Every declaration in src/styles/{global,sections,live}.css that hard-codes a colour is re-emitted under
`html[data-theme="light"]` with the colour mapped: dark surfaces -> frosted white glass, light text -> navy/charcoal,
neon text -> a darker shade of the same hue, heavy black shadows -> soft navy shadows. Colours that already read well
on white (saturated accents used as fills, translucent tints) are left alone. Dark mode is untouched.
Hand-tuned rules live in src/styles/theme-light.css, which is loaded after this file.
"""
from __future__ import annotations

import colorsys
import re
from pathlib import Path

SRC = Path("src/styles")
FILES = ["global.css", "sections.css", "live.css"]
OUT = SRC / "theme-light.generated.css"
P = 'html[data-theme="light"]'
COLOR = re.compile(r"#[0-9a-fA-F]{8}\b|#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\([^)]*\)")
TEXT_PROPS = {"color", "-webkit-text-fill-color", "caret-color", "text-decoration-color", "outline-color"}
SURFACE_PROPS = {"background", "background-color", "background-image"}
LINE_PROPS = {"border", "border-color", "border-top", "border-bottom", "border-left", "border-right", "border-top-color", "border-bottom-color", "border-left-color", "border-right-color"}
SHADOW_PROPS = {"box-shadow", "text-shadow", "filter"}
PAINT_PROPS = {"fill", "stroke"}


def parse(c: str):
    c = c.strip()
    if c.startswith("#"):
        h = c[1:]
        if len(h) == 3:
            h = "".join(x * 2 for x in h)
        r, g, b = int(h[0:2], 16), int(h[2:4], 16), int(h[4:6], 16)
        a = int(h[6:8], 16) / 255 if len(h) == 8 else 1.0
        return r, g, b, a
    nums = [x.strip() for x in re.split(r"[ ,/]+", c[c.index("(") + 1:-1]) if x.strip()]
    r, g, b = (float(x) for x in nums[:3])
    a = float(nums[3][:-1]) / 100 if len(nums) > 3 and nums[3].endswith("%") else float(nums[3]) if len(nums) > 3 else 1.0
    return r, g, b, a


def fmt(r, g, b, a):
    r, g, b = (max(0, min(255, round(x))) for x in (r, g, b))
    return f"rgba({r},{g},{b},{round(a, 3)})" if a < 0.999 else f"#{r:02x}{g:02x}{b:02x}"


def hls(r, g, b):
    return colorsys.rgb_to_hls(r / 255, g / 255, b / 255)


def to_text(c: str) -> str:
    """Light or neon text -> dark text of the same hue (greys become navy / charcoal)."""
    r, g, b, a = parse(c)
    h, l, s = hls(r, g, b)
    if l < 0.45:
        return c
    nl = max(0.14, min(0.40, 1.05 - l))
    if s < 0.25:                                   # greys -> navy-tinted charcoal
        h, s = 0.61, 0.45
    else:
        s = min(1.0, s * 0.9 + 0.1)
    rr, gg, bb = colorsys.hls_to_rgb(h, nl, s)
    return fmt(rr * 255, gg * 255, bb * 255, max(a, 0.85) if a < 1 else 1)


def to_surface(c: str) -> str:
    r, g, b, a = parse(c)
    h, l, s = hls(r, g, b)
    if l < 0.22:                                   # dark panel -> frosted white glass
        return fmt(255, 255, 255, min(0.82, 0.18 + a * 0.6))
    return c


def to_line(c: str) -> str:
    r, g, b, a = parse(c)
    h, l, s = hls(r, g, b)
    if l < 0.22:
        return fmt(15, 27, 51, min(0.16, 0.06 + a * 0.1))
    if s < 0.25 and l > 0.5:                       # pale grey hairlines -> navy hairlines
        return fmt(15, 27, 51, min(0.18, a * 0.9))
    return c


def to_shadow(c: str) -> str:
    r, g, b, a = parse(c)
    h, l, s = hls(r, g, b)
    if l < 0.15:
        return fmt(20, 34, 64, min(0.16, a * 0.35))
    return c


def to_paint(c: str) -> str:
    r, g, b, a = parse(c)
    h, l, s = hls(r, g, b)
    if s < 0.25 and l > 0.7:                       # pale grey/white SVG text and lines -> dark
        return to_text(c)
    if l < 0.15 and a > 0.3:                       # near-black SVG fills -> white
        return fmt(255, 255, 255, min(0.9, a))
    return c


def mapper(prop: str, clip_text: bool):
    if prop in TEXT_PROPS or (clip_text and prop in SURFACE_PROPS):
        return to_text
    if prop in SURFACE_PROPS:
        return to_surface
    if prop in LINE_PROPS:
        return to_line
    if prop in SHADOW_PROPS:
        return to_shadow
    if prop in PAINT_PROPS:
        return to_paint
    return None


def prefix(sel: str) -> str:
    out = []
    for s in sel.split(","):
        s = s.strip()
        if not s:
            continue
        if s.startswith(":root"):
            out.append(P + s[5:])
        elif s == "html" or s.startswith("html.") or s.startswith("html "):
            out.append(P + s[4:])
        else:
            out.append(f"{P} {s}")
    return ",".join(out)


def rules(css: str):
    """Yield (at_rule_or_None, selector, body) for plain rules, one level of @media/@supports; @keyframes skipped."""
    css = re.sub(r"/\*.*?\*/", "", css, flags=re.S)
    i, n = 0, len(css)
    while i < n:
        j = css.find("{", i)
        if j < 0:
            return
        head = css[i:j].strip()
        if head.startswith("@media") or head.startswith("@supports"):
            depth, k = 1, j + 1
            while depth and k < n:
                depth += {"{": 1, "}": -1}.get(css[k], 0); k += 1
            for _, s, b in rules(css[j + 1:k - 1]):
                yield head, s, b
            i = k
        elif head.startswith("@"):
            depth, k = 1, j + 1
            while depth and k < n:
                depth += {"{": 1, "}": -1}.get(css[k], 0); k += 1
            i = k
        else:
            k = css.find("}", j)
            yield None, head, css[j + 1:k]
            i = k + 1


def main():
    out = ["/* GENERATED by scripts/make_light_theme.py from global.css, sections.css and live.css: do not edit by hand. */"]
    count = 0
    for f in FILES:
        out.append(f"\n/* ---- {f} ---- */")
        for at, sel, body in rules((SRC / f).read_text()):
            decls = [d.strip() for d in body.split(";") if ":" in d]
            clip_text = any(re.match(r"(-webkit-)?background-clip\s*:\s*text", d) for d in decls)
            new = []
            for d in decls:
                prop, val = (x.strip() for x in d.split(":", 1))
                m = mapper(prop, clip_text)
                if not m or not COLOR.search(val):
                    continue
                nv = COLOR.sub(lambda mm: m(mm.group(0)), val)
                if nv != val:
                    new.append(f"{prop}:{nv}")
            if new:
                rule = f"{prefix(sel)}{{{';'.join(new)}}}"
                out.append(f"{at}{{{rule}}}" if at else rule)
                count += len(new)
    OUT.write_text("\n".join(out) + "\n")
    print(f"wrote {OUT} ({count} declarations)")


if __name__ == "__main__":
    main()
