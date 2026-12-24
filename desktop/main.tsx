import "./fonts.css";
import "@/app/globals.css";
import { createRoot } from "react-dom/client";
import { App } from "@/ui/App";

const root = document.getElementById("root");
if (!root) throw new Error("desktop/index.html has no #root");
createRoot(root).render(<App />);
