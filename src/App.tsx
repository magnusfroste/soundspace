import { lazy, Suspense } from "react";
import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ThemeProvider } from "next-themes";
import { oauthReturnPath } from "@/lib/oauth-return-path";
import { AuthProvider, useAuth } from "@/contexts/AuthContext";
import { PlayerProvider } from "@/contexts/PlayerContext";
import { AppLayout } from "@/components/AppLayout";
import Index from "@/pages/Index";
import AuthPage from "@/pages/Auth";
import Onboarding from "@/pages/Onboarding";
import HomePage from "@/pages/Home";
import PlaylistsPage from "@/pages/Playlists";
import PlaylistDetail from "@/pages/PlaylistDetail";
import NowPlaying from "@/pages/NowPlaying";
import SchedulePage from "@/pages/Schedule";
import AnnouncementsPage from "@/pages/Announcements";
import MyPlaylists from "@/pages/MyPlaylists";
import MyPlaylistDetail from "@/pages/MyPlaylistDetail";
import NotFound from "@/pages/NotFound";
import ProfilePage from "@/pages/ProfilePage";

// Lazy-loaded admin pages — only fetched when an admin navigates there
const AdminDashboard = lazy(() => import("@/pages/AdminDashboard"));
const AdminLibrary = lazy(() => import("@/pages/AdminLibrary"));
const AdminPlaylists = lazy(() => import("@/pages/AdminPlaylists"));
const AdminSettings = lazy(() => import("@/pages/AdminSettings"));
const AdminUsers = lazy(() => import("@/pages/AdminUsers"));
const AdminMCP = lazy(() => import("@/pages/AdminMCP"));
const AdminTrash = lazy(() => import("@/pages/AdminTrash"));

function LazyFallback() {
  return (
    <div className="flex items-center justify-center py-24">
      <div className="animate-pulse text-muted-foreground text-sm">Loading…</div>
    </div>
  );
}

const queryClient = new QueryClient();

function ProtectedRoutes() {
  const { user, loading } = useAuth();
  if (loading) return <div className="min-h-screen flex items-center justify-center bg-background"><div className="animate-pulse text-muted-foreground">Loading...</div></div>;
  if (!user) return <Navigate to="/auth" replace />;
  return <PlayerProvider><AppLayout /></PlayerProvider>;
}

function AuthGuard() {
  const { user, loading, isNewAccount } = useAuth();
  if (loading) return null;
  if (user) {
    const next = oauthReturnPath(new URLSearchParams(window.location.search).get("next"));
    // A new account is signed in at once and starts with onboarding.
    return <Navigate to={next !== "/" ? next : isNewAccount ? "/onboarding" : "/app"} replace />;
  }
  return <AuthPage />;
}

function OnboardingGuard() {
  const { user, loading } = useAuth();
  if (loading) return null;
  if (!user) return <Navigate to="/auth" replace />;
  return <Onboarding />;
}

const App = () => (
  <ThemeProvider attribute="class" defaultTheme="dark" storageKey="soundspace-theme">
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <BrowserRouter>
          <AuthProvider>
            <Routes>
              <Route path="/" element={<Index />} />
              <Route path="/auth" element={<AuthGuard />} />
              <Route path="/onboarding" element={<OnboardingGuard />} />
              <Route element={<ProtectedRoutes />}>
                <Route path="/app" element={<HomePage />} />
                <Route path="/playlists" element={<PlaylistsPage />} />
                <Route path="/playlists/:id" element={<PlaylistDetail />} />
                <Route path="/schedule" element={<SchedulePage />} />
                <Route path="/now-playing" element={<NowPlaying />} />
                <Route path="/announcements" element={<AnnouncementsPage />} />
                <Route path="/my-playlists" element={<MyPlaylists />} />
                <Route path="/my-playlists/:id" element={<MyPlaylistDetail />} />
                <Route path="/admin" element={<Suspense fallback={<LazyFallback />}><AdminDashboard /></Suspense>} />
                <Route path="/admin/library" element={<Suspense fallback={<LazyFallback />}><AdminLibrary /></Suspense>} />
                <Route path="/admin/playlists" element={<Suspense fallback={<LazyFallback />}><AdminPlaylists /></Suspense>} />
                <Route path="/admin/settings" element={<Suspense fallback={<LazyFallback />}><AdminSettings /></Suspense>} />
                <Route path="/admin/users" element={<Suspense fallback={<LazyFallback />}><AdminUsers /></Suspense>} />
                <Route path="/admin/mcp" element={<Suspense fallback={<LazyFallback />}><AdminMCP /></Suspense>} />
                <Route path="/admin/trash" element={<Suspense fallback={<LazyFallback />}><AdminTrash /></Suspense>} />
                <Route path="/profile" element={<ProfilePage />} />
              </Route>
              <Route path="*" element={<NotFound />} />
            </Routes>
          </AuthProvider>
        </BrowserRouter>
      </TooltipProvider>
    </QueryClientProvider>
  </ThemeProvider>
);

export default App;
