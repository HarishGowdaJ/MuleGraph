import { lazy, Suspense } from "react";
import { MotionConfig } from "motion/react";
import { BrowserRouter, Navigate, Route, Routes } from "react-router-dom";
import { RunProvider } from "./app/RunContext";

const Landing = lazy(() => import("./pages/Landing"));
const Shell = lazy(() => import("./app/Shell"));
const LiveView = lazy(() => import("./app/LiveView"));
const DatasetView = lazy(() => import("./app/DatasetView"));
const NetworkView = lazy(() => import("./app/NetworkView"));
const AlertsView = lazy(() => import("./app/AlertsView"));
const CopilotView = lazy(() => import("./app/CopilotView"));
const BenchmarksView = lazy(() => import("./app/BenchmarksView"));
const FeedbackView = lazy(() => import("./app/FeedbackView"));
const CrossBankView = lazy(() => import("./app/CrossBankView"));

function Loading() { return <div className="boot" role="status" aria-live="polite"><span className="spin" /><span className="mono">loading…</span></div>; }

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <BrowserRouter>
        <a href="#main" className="skip">Skip to content</a>
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Landing />} />
            <Route path="/cross-bank-intelligence" element={<Navigate to="/app/cross-bank-intelligence" replace />} />
            <Route path="/app" element={<RunProvider><Shell /></RunProvider>}>
              <Route index element={<Navigate to="dataset" replace />} />
              <Route path="live" element={<LiveView />} />
              <Route path="dataset" element={<DatasetView />} />
              <Route path="network" element={<NetworkView />} />
              <Route path="alerts" element={<AlertsView />} />
              <Route path="copilot" element={<CopilotView />} />
              <Route path="benchmarks" element={<BenchmarksView />} />
              <Route path="feedback" element={<FeedbackView />} />
              <Route path="cross-bank-intelligence" element={<CrossBankView />} />
            </Route>
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </MotionConfig>
  );
}
