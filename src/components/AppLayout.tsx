import { Outlet } from "react-router-dom";
import { SidebarProvider } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/AppSidebar";
import { PlayerBar } from "@/components/PlayerBar";
import { MobileNav } from "@/components/MobileNav";
import { AppHeader } from "@/components/AppHeader";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { useIsMobile } from "@/hooks/use-mobile";

export function AppLayout() {
  const isMobile = useIsMobile();

  return (
    <SidebarProvider>
      <div className="min-h-screen flex w-full">
        {!isMobile && <AppSidebar />}

        <div className="flex-1 flex flex-col h-screen overflow-hidden">
          <AppHeader />

          <main
            className="flex-1 overflow-auto p-4 md:p-6 pb-36 md:pb-6"
            data-scroll-container
          >
            <ErrorBoundary fallbackMessage="This page encountered an error">
              <Outlet />
            </ErrorBoundary>
          </main>

          <div className="flex-shrink-0">
            <ErrorBoundary fallbackMessage="Player error" compact>
              <PlayerBar />
            </ErrorBoundary>
          </div>
        </div>

        {/* Mobile bottom navigation */}
        {isMobile && <MobileNav />}
      </div>
    </SidebarProvider>
  );
}
