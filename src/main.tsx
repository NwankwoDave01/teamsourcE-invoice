import { lazy, Suspense } from "react";
import { createRoot } from "react-dom/client";
import "@fontsource-variable/geologica";
import App from "./App.tsx";
import "./index.css";
import { isOwnerSite } from "@/lib/ownerSite";

const OwnerApp = lazy(() => import("./OwnerApp.tsx"));

createRoot(document.getElementById("root")!).render(isOwnerSite() ? <Suspense fallback={null}><OwnerApp /></Suspense> : <App />);
