import React from "react";
import { createRoot } from "react-dom/client";
import { HashRouter, Route, Routes } from "react-router";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./style.css";
import App from "./App";
import Home from "./pages/Home";
import NotePage from "./pages/NotePage";
import EnvironmentsPage from "./pages/EnvironmentsPage";
import GraphPage from "./pages/GraphPage";
import ScreenPage from "./pages/ScreenPage";
import { DataProvider } from "./lib/data";
import FilePage from "./pages/FilePage";
import ClaudePage from "./pages/ClaudePage";
import CardsPage from "./pages/CardsPage";

createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <DataProvider>
      <HashRouter>
        <Routes>
          <Route element={<App />}>
            <Route index element={<Home />} />
            <Route path="note/:id" element={<NotePage />} />
            <Route path="envs" element={<EnvironmentsPage />} />
            <Route path="graph" element={<GraphPage />} />
            <Route path="screen/:envId" element={<ScreenPage />} />
            <Route path="file/:path" element={<FilePage />} />
            <Route path="claude" element={<ClaudePage />} />
            <Route path="cards" element={<CardsPage />} />
          </Route>
        </Routes>
      </HashRouter>
    </DataProvider>
  </React.StrictMode>,
);
