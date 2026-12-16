import React, { createContext, useContext, useEffect, useState } from "react";
import { User, Session } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";

type AppRole = "admin" | "business";

interface AuthContextType {
  user: User | null;
  session: Session | null;
  role: AppRole | null;
  loading: boolean;
  /** True from a sign-up in this page load until the next sign-in or sign-out. */
  isNewAccount: boolean;
  signIn: (email: string, password: string) => Promise<{ error: Error | null }>;
  /** A new account is signed in at once (no confirmation mail); `signedIn` says whether a session came back. */
  signUp: (email: string, password: string) => Promise<{ error: Error | null; signedIn: boolean }>;
  signOut: () => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [role, setRole] = useState<AppRole | null>(null);
  const [loading, setLoading] = useState(true);
  const [isNewAccount, setIsNewAccount] = useState(false);

  useEffect(() => {
    const { data: { subscription } } = supabase.auth.onAuthStateChange(
      (_event, session) => {
        setSession(session);
        setUser(session?.user ?? null);

        if (session?.user) {
          setTimeout(() => {
            fetchRole(session.user.id);
          }, 0);
        } else {
          setRole(null);
          setLoading(false);
        }
      }
    );

    supabase.auth.getSession().then(({ data: { session } }) => {
      setSession(session);
      setUser(session?.user ?? null);
      if (session?.user) {
        fetchRole(session.user.id);
      } else {
        setLoading(false);
      }
    });

    return () => subscription.unsubscribe();
  }, []);

  async function fetchRole(userId: string) {
    const { data } = await supabase
      .from("user_roles")
      .select("role")
      .eq("user_id", userId)
      .maybeSingle();
    setRole((data?.role as AppRole) ?? "business");
    setLoading(false);
  }

  const signIn = async (email: string, password: string) => {
    setIsNewAccount(false);
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    return { error: error as Error | null };
  };

  const signUp = async (email: string, password: string) => {
    // Set before the call: the session arrives (and the guards re-render) before signUp returns.
    setIsNewAccount(true);
    const { data, error } = await supabase.auth.signUp({ email, password });
    const signedIn = !error && !!data.session;
    if (!signedIn) setIsNewAccount(false);
    return { error: error as Error | null, signedIn };
  };

  const signOut = async () => {
    setIsNewAccount(false);
    await supabase.auth.signOut();
  };

  return (
    <AuthContext.Provider value={{ user, session, role, loading, isNewAccount, signIn, signUp, signOut }}>
      {children}
    </AuthContext.Provider>
  );
}
