import { User } from "lucide-react";
import { Avatar, AvatarImage, AvatarFallback } from "@/components/ui/avatar";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { useAuth } from "@/contexts/AuthContext";
import { NavLink } from "react-router-dom";
import { useProfile } from "@/hooks/useProfile";
import { ThemeToggle } from "@/components/ThemeToggle";

export function AppHeader() {
  const { user } = useAuth();
  const { data: profile } = useProfile(user?.id);

  return (
    <header className="h-12 flex items-center justify-between border-b border-border bg-background/95 backdrop-blur-sm px-4 flex-shrink-0">
      <div className="flex items-center gap-3">
        <SidebarTrigger className="h-7 w-7" />
      </div>

      {/* Right side — theme toggle + profile access */}
      <div className="flex items-center gap-2">
        <ThemeToggle />

        <NavLink
          to="/profile"
          className="hidden sm:flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-xs font-medium text-muted-foreground hover:text-foreground hover:bg-muted transition-colors"
        >
          <User className="h-3.5 w-3.5" />
          Profile
        </NavLink>

        <NavLink to="/profile" className="hover:opacity-80 transition-opacity" aria-label="Open profile page">
          <Avatar className="h-7 w-7">
            {profile?.avatar_url && <AvatarImage src={profile.avatar_url} alt={profile?.display_name ?? "User"} />}
            <AvatarFallback className="text-[10px] bg-muted">
              {profile?.display_name ? profile.display_name.slice(0, 2).toUpperCase() : "?"}
            </AvatarFallback>
          </Avatar>
        </NavLink>
      </div>
    </header>
  );
}
