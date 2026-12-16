import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { formatDistanceToNow } from "date-fns";
import {
  Network, Key, Copy, Check, Wrench, Globe, Plus, Trash2, Loader2, Terminal, AlertTriangle,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/contexts/AuthContext";
import { generateApiToken, sha256Hex, tokenPrefix } from "@/lib/api-token";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { toast } from "sonner";
import type { Tables } from "@/integrations/supabase/types";

type ApiToken = Pick<Tables<"api_tokens">, "id" | "name" | "prefix" | "created_at" | "last_used_at">;

/** What `GET /mcp` answers (public, no token). */
interface McpInfo {
  name?: string;
  version?: string;
  protocol?: string;
  endpoint?: string;
  tools?: Array<{ name: string; description?: string }>;
}

function mcpEndpoint(): string {
  return `${window.location.origin}/mcp`;
}

async function copyText(text: string, label: string) {
  try {
    await navigator.clipboard.writeText(text);
    toast.success(`${label} copied`);
  } catch {
    toast.error("Could not copy – select the text and copy it by hand");
  }
}

function timeAgo(value: string | null): string {
  if (!value) return "Never";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return formatDistanceToNow(date, { addSuffix: true });
}

/* ─── Endpoint ─── */
function EndpointCard({ endpoint }: { endpoint: string }) {
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Globe className="h-4 w-4 text-muted-foreground" />
          Endpoint
        </CardTitle>
        <CardDescription>MCP over Streamable HTTP – point any MCP client here</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="flex items-center gap-2">
          <code className="flex-1 text-xs bg-muted/50 px-3 py-2 rounded-md font-mono truncate">{endpoint}</code>
          <Button variant="ghost" size="icon" aria-label="Copy endpoint" onClick={() => copyText(endpoint, "Endpoint")}>
            <Copy className="h-4 w-4" />
          </Button>
        </div>
        <p className="text-xs text-muted-foreground mt-2">
          Every call carries the header <code>Authorization: Bearer &lt;token&gt;</code> with a token from this page.
        </p>
      </CardContent>
    </Card>
  );
}

/* ─── Tokens ─── */
function TokensCard() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const [createOpen, setCreateOpen] = useState(false);
  const [name, setName] = useState("");
  // The clear-text token lives only here, until the dialog that shows it is closed.
  const [newToken, setNewToken] = useState<{ name: string; token: string } | null>(null);
  const [copied, setCopied] = useState(false);
  const [revoking, setRevoking] = useState<ApiToken | null>(null);

  const { data: tokens = [], isLoading, error } = useQuery({
    queryKey: ["api-tokens"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("api_tokens")
        .select("id, name, prefix, created_at, last_used_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as ApiToken[];
    },
  });

  const createToken = useMutation({
    mutationFn: async (tokenName: string) => {
      if (!user) throw new Error("You are not signed in");
      if (!globalThis.crypto?.subtle) throw new Error("This browser cannot make a token here (a secure https page is needed)");
      const token = generateApiToken();
      const { error } = await supabase.from("api_tokens").insert({
        name: tokenName,
        token_hash: await sha256Hex(token),
        prefix: tokenPrefix(token),
        created_by: user.id,
      });
      if (error) throw error;
      return { name: tokenName, token };
    },
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
      setCreateOpen(false);
      setName("");
      setCopied(false);
      setNewToken(created);
    },
    onError: (e: Error) => toast.error(`Could not create the token: ${e.message}`),
  });

  const revokeToken = useMutation({
    mutationFn: async (token: ApiToken) => {
      const { error } = await supabase.from("api_tokens").delete().eq("id", token.id);
      if (error) throw error;
      return token;
    },
    onSuccess: (token) => {
      queryClient.invalidateQueries({ queryKey: ["api-tokens"] });
      toast.success(`Token "${token.name}" revoked`);
    },
    onError: (e: Error) => toast.error(`Could not revoke the token: ${e.message}`),
    onSettled: () => setRevoking(null),
  });

  const trimmedName = name.trim();

  return (
    <Card>
      <CardHeader className="pb-3 flex flex-row items-start justify-between gap-4 space-y-0">
        <div className="space-y-1.5">
          <CardTitle className="text-sm font-semibold flex items-center gap-2">
            <Key className="h-4 w-4 text-muted-foreground" />
            Tokens
          </CardTitle>
          <CardDescription>
            One token per agent. A token gives the agent the tools below; only its fingerprint is stored here.
          </CardDescription>
        </div>
        <Button size="sm" className="gap-2 flex-shrink-0" onClick={() => setCreateOpen(true)}>
          <Plus className="h-4 w-4" />
          New token
        </Button>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <p className="text-sm text-destructive py-4">Could not load the tokens: {(error as Error).message}</p>
        ) : tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4">
            No tokens yet. Create one and give it to the agent that should administer the catalogue.
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Token</TableHead>
                <TableHead>Created</TableHead>
                <TableHead>Last used</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {tokens.map((token) => (
                <TableRow key={token.id}>
                  <TableCell className="font-medium">{token.name}</TableCell>
                  <TableCell><code className="text-xs font-mono">{token.prefix}…</code></TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap" title={token.created_at}>
                    {timeAgo(token.created_at)}
                  </TableCell>
                  <TableCell className="text-xs text-muted-foreground whitespace-nowrap" title={token.last_used_at ?? undefined}>
                    {timeAgo(token.last_used_at)}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-muted-foreground hover:text-destructive"
                      aria-label={`Revoke token ${token.name}`}
                      onClick={() => setRevoking(token)}
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>

      {/* Create: ask for a name */}
      <Dialog open={createOpen} onOpenChange={(open) => { setCreateOpen(open); if (!open) setName(""); }}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New token</DialogTitle>
            <DialogDescription>
              Name it after the agent that will use it, so you know which one to revoke later.
            </DialogDescription>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (trimmedName && !createToken.isPending) createToken.mutate(trimmedName);
            }}
          >
            <div className="space-y-2">
              <Label htmlFor="token-name">Name</Label>
              <Input
                id="token-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Music Studio"
                maxLength={80}
                autoFocus
              />
            </div>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCreateOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={!trimmedName || createToken.isPending} className="gap-2">
                {createToken.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
                Create token
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Created: show the token once */}
      <Dialog open={!!newToken} onOpenChange={(open) => { if (!open) setNewToken(null); }}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Token "{newToken?.name}" created</DialogTitle>
            <DialogDescription>Copy it now and give it to the agent.</DialogDescription>
          </DialogHeader>
          <div className="flex items-center gap-2">
            <code className="flex-1 text-xs bg-muted/50 px-3 py-2 rounded-md font-mono break-all select-all">
              {newToken?.token}
            </code>
            <Button
              variant="outline"
              size="sm"
              className="gap-2 flex-shrink-0"
              onClick={async () => {
                if (!newToken) return;
                await copyText(newToken.token, "Token");
                setCopied(true);
              }}
            >
              {copied ? <Check className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
              Copy
            </Button>
          </div>
          <div className="flex items-start gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm">
            <AlertTriangle className="h-4 w-4 mt-0.5 flex-shrink-0 text-amber-500" />
            <p>
              This is the only time the token is shown. It cannot be shown again – if it is lost, revoke it and
              create a new one.
            </p>
          </div>
          <DialogFooter>
            <Button onClick={() => setNewToken(null)}>Done</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke: confirm */}
      <AlertDialog open={!!revoking} onOpenChange={(open) => { if (!open && !revokeToken.isPending) setRevoking(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Revoke token "{revoking?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>
              The agent that uses <code>{revoking?.prefix}…</code> loses access at once. This cannot be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={revokeToken.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={revokeToken.isPending}
              onClick={(e) => {
                // Keep the dialog open until the row is gone.
                e.preventDefault();
                if (revoking) revokeToken.mutate(revoking);
              }}
            >
              {revokeToken.isPending ? "Revoking…" : "Revoke"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
}

/* ─── Connect ─── */
function Snippet({ title, code, label }: { title: string; code: string; label: string }) {
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-medium">{title}</p>
        <Button variant="ghost" size="sm" className="gap-2" onClick={() => copyText(code, label)}>
          <Copy className="h-3.5 w-3.5" />
          Copy
        </Button>
      </div>
      <pre className="text-xs bg-muted/50 p-3 rounded-md font-mono overflow-x-auto whitespace-pre">{code}</pre>
    </div>
  );
}

function ConnectCard({ endpoint }: { endpoint: string }) {
  const config = JSON.stringify(
    {
      mcpServers: {
        soundspace: {
          url: endpoint,
          headers: { Authorization: "Bearer <token>" },
        },
      },
    },
    null,
    2,
  );
  const claudeCode = `claude mcp add --transport http soundspace ${endpoint} --header "Authorization: Bearer <token>"`;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Terminal className="h-4 w-4 text-muted-foreground" />
          Connect an agent
        </CardTitle>
        <CardDescription>
          Replace <code>&lt;token&gt;</code> with a token from this page.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <Snippet title="MCP client configuration" code={config} label="Configuration" />
        <Snippet title="Claude Code" code={claudeCode} label="Command" />
        <p className="text-sm text-muted-foreground">
          Hermes, OpenClaw and other agents that speak MCP over HTTP connect the same way: this endpoint and the
          header <code>Authorization: Bearer &lt;token&gt;</code>.
        </p>
      </CardContent>
    </Card>
  );
}

/* ─── Tools ─── */
function ToolsCard({ endpoint }: { endpoint: string }) {
  const { data: info, isLoading, error } = useQuery({
    queryKey: ["mcp-info", endpoint],
    queryFn: async () => {
      const response = await fetch(endpoint, { headers: { Accept: "application/json" } });
      if (!response.ok) throw new Error(`The endpoint answered ${response.status}`);
      return (await response.json()) as McpInfo;
    },
    retry: 1,
  });

  const tools = Array.isArray(info?.tools) ? info.tools : [];

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-semibold flex items-center gap-2">
          <Wrench className="h-4 w-4 text-muted-foreground" />
          Tools
          {info && <Badge variant="secondary">{tools.length}</Badge>}
        </CardTitle>
        <CardDescription>
          What an agent with a token can do, as the endpoint itself lists it
          {info?.name ? ` (${info.name}${info.version ? ` ${info.version}` : ""})` : ""}.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="flex items-center justify-center py-8">
            <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
          </div>
        ) : error ? (
          <p className="text-sm text-destructive py-4">
            Could not load the tool list from {endpoint}: {(error as Error).message}
          </p>
        ) : tools.length === 0 ? (
          <p className="text-sm text-muted-foreground py-4">The endpoint lists no tools.</p>
        ) : (
          <div className="divide-y divide-border">
            {tools.map((tool) => (
              <div key={tool.name} className="py-2.5 flex flex-col gap-1 sm:flex-row sm:items-baseline sm:gap-4">
                <code className="text-xs font-mono text-primary sm:w-56 flex-shrink-0 break-all">{tool.name}</code>
                <p className="text-sm text-muted-foreground">{tool.description || "—"}</p>
              </div>
            ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* ─── Page ─── */
export default function AdminMCP() {
  const endpoint = mcpEndpoint();

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold flex items-center gap-2">
          <Network className="h-6 w-6 text-primary" />
          MCP Server
        </h1>
        <p className="text-muted-foreground mt-1">
          The door for agents: an AI agent with a token administers the catalogue through the Model Context
          Protocol.
        </p>
      </div>

      <EndpointCard endpoint={endpoint} />
      <TokensCard />
      <ConnectCard endpoint={endpoint} />
      <ToolsCard endpoint={endpoint} />
    </div>
  );
}
