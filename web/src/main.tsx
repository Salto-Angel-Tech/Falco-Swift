import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { HashRouter } from "react-router-dom";
import { App } from "@/App";
import { MotionProvider } from "@/components/motion/MotionProvider";
import { ProjectProvider } from "@/components/projects/ProjectProvider";
import "./index.css";

createRoot(document.getElementById("root") as HTMLElement).render(
  <StrictMode>
    <HashRouter>
      <MotionProvider>
        {/* Owns the query client: one per project, so data never crosses projects. */}
        <ProjectProvider>
          <App />
        </ProjectProvider>
      </MotionProvider>
    </HashRouter>
  </StrictMode>,
);
