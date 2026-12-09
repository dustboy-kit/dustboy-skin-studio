import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import App from "./App";
import KitStudio from "./kit/KitStudio";
import Gallery from "./Gallery";
import { loadBoards } from "./lib/boards";

// The board profiles first (boards/index.json): the screen size and the engine build come from them.
// The Gallery draws NC28 designs, so it always runs with the NC28's profile.
const gallery = new URLSearchParams(location.search).get("view") === "gallery";
loadBoards(gallery ? "nc28" : undefined).then((board) => {
  const view = gallery ? <Gallery /> : board.studio === "kit" ? <KitStudio /> : <App />;
  createRoot(document.getElementById("root")!).render(<StrictMode>{view}</StrictMode>);
});
