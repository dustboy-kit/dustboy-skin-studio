import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import KitStudio from "./kit/KitStudio";
import Gallery from "./Gallery";
import { currentBoard } from "./BoardSwitch";

const q = new URLSearchParams(location.search);
const view = q.get("view") === "gallery" ? <Gallery /> : currentBoard() === "kit" ? <KitStudio /> : <App />;
createRoot(document.getElementById("root")!).render(<StrictMode>{view}</StrictMode>);
