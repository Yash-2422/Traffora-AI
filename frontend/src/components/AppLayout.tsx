import { useEffect, useState } from "react";
import { Outlet, useLocation } from "react-router-dom";
import { Sidebar } from "./Sidebar";
import { TopNavbar } from "./TopNavbar";
import { VoiceProvider } from "../context/VoiceContext";

/** Application shell: collapsible sidebar, sticky top bar, scrolling content with a page-enter transition. */
export function AppLayout() {
  const [navOpen, setNavOpen] = useState(false);
  const location = useLocation();

  // Close the mobile drawer and return to the top when the route changes.
  useEffect(() => {
    setNavOpen(false);
    window.scrollTo({ top: 0 });
  }, [location.pathname]);

  const fullBleed = location.pathname === "/map";

  return (
    <VoiceProvider>
    <div className="flex min-h-screen bg-app">
      <Sidebar open={navOpen} onClose={() => setNavOpen(false)} />
      <div className="flex min-w-0 flex-1 flex-col">
        <TopNavbar onMenu={() => setNavOpen(true)} />
        <main key={location.pathname} className={`page-enter mx-auto w-full flex-1 ${fullBleed ? "max-w-none p-3 sm:p-4" : "max-w-[1600px] px-4 py-6 sm:px-6 lg:py-8"}`}>
          <Outlet />
        </main>
        {!fullBleed && (
          <footer className="border-t border-line px-4 py-4 text-[11px] text-muted sm:px-6">
            Traffora-AI · emergency priority (P1) · traffic optimisation (P2) · parking advice (P3) · every signal action passes an independent safety validator
          </footer>
        )}
      </div>
    </div>
    </VoiceProvider>
  );
}