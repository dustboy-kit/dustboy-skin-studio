import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import KitStudio from "./kit/KitStudio";
import { currentBoard } from "./BoardSwitch";

const board = currentBoard();
createRoot(document.getElementById("root")!).render(<StrictMode>{board === "kit" ? <KitStudio /> : <App />}</StrictMode>);
