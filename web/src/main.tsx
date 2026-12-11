import { createRoot } from "react-dom/client";
import "./styles/global.css";
import "./styles/sections.css";
import "./styles/theme-light.generated.css";
import "./styles/theme-light.css";
import App from "./App";

createRoot(document.getElementById("root")!).render(<App />);
