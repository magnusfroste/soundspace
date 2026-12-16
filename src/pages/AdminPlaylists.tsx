import { useState } from "react";
import { ListMusic, Plus, Loader2, Trash2, Pencil, Music } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import type { Tables } from "@/integrations/supabase/types";

type Playlist = Omit<Tables<"playlists">, "category"> & { playlist_songs: { count: number }[] };

export default function AdminPlaylists() {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [editingPlaylist, setEditingPlaylist] = useState<Playlist | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const { data: playlists, isLoading } = useQuery({
    queryKey: ["admin-playlists"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("playlists")
        .select("*, playlist_songs(count)")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data as Playlist[];
    },
  });

  const deletePlaylist = useMutation({
    mutationFn: async (id: string) => {
      await supabase.from("playlist_songs").delete().eq("playlist_id", id);
      const { error } = await supabase.from("playlists").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-playlists"] });
      toast({ title: "Playlist deleted" });
    },
  });

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold flex items-center gap-2">
          <ListMusic className="h-6 w-6 text-primary" />
          Manage Playlists
        </h1>

        <Button onClick={() => setIsCreateOpen(true)}>
          <Plus className="h-4 w-4 mr-2" />
          New Playlist
        </Button>
      </div>

      {/* Create Dialog */}
      <PlaylistDialog
        open={isCreateOpen}
        onOpenChange={setIsCreateOpen}
        mode="create"
      />

      {/* Edit Dialog */}
      <PlaylistDialog
        open={!!editingPlaylist}
        onOpenChange={(open) => !open && setEditingPlaylist(null)}
        mode="edit"
        playlist={editingPlaylist}
      />

      {/* Playlist Grid */}
      {isLoading ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {[...Array(3)].map((_, i) => (
            <div key={i} className="glass rounded-xl p-4 animate-pulse">
              <div className="h-32 rounded-lg bg-muted mb-3" />
              <div className="h-4 bg-muted rounded w-3/4 mb-2" />
              <div className="h-3 bg-muted rounded w-1/2" />
            </div>
          ))}
        </div>
      ) : playlists && playlists.length > 0 ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {playlists.map((pl) => (
            <div key={pl.id} className="glass rounded-xl p-4 group">
              <div className="h-32 rounded-lg bg-muted mb-3 flex items-center justify-center overflow-hidden relative">
                {pl.cover_image_url ? (
                  <img
                    src={pl.cover_image_url}
                    alt={pl.title}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <Music className="h-10 w-10 text-muted-foreground" />
                )}
                <div className="absolute inset-0 bg-black/60 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2">
                  <Button
                    variant="secondary"
                    size="icon"
                    onClick={() => setEditingPlaylist(pl)}
                  >
                    <Pencil className="h-4 w-4" />
                  </Button>
                  <Button
                    variant="destructive"
                    size="icon"
                    onClick={() => deletePlaylist.mutate(pl.id)}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              </div>
              <h3 className="font-semibold truncate">{pl.title}</h3>
              <p className="text-xs text-muted-foreground truncate mt-1">
                {pl.playlist_songs?.[0]?.count ?? 0} songs
              </p>
            </div>
          ))}
        </div>
      ) : (
        <div className="glass rounded-xl p-8 text-center">
          <ListMusic className="h-12 w-12 text-muted-foreground mx-auto mb-3" />
          <p className="text-muted-foreground">No playlists yet. Create one to get started.</p>
        </div>
      )}
    </div>
  );
}

interface PlaylistDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  playlist?: Playlist | null;
}

function PlaylistDialog({ open, onOpenChange, mode, playlist }: PlaylistDialogProps) {
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Sync form with playlist when editing
  const resetForm = () => {
    if (mode === "edit" && playlist) {
      setTitle(playlist.title);
      setDescription(playlist.description || "");
    } else {
      setTitle("");
      setDescription("");
    }
  };

  // Reset form when dialog opens/closes or playlist changes
  const handleOpenChange = (newOpen: boolean) => {
    if (newOpen) {
      resetForm();
    }
    onOpenChange(newOpen);
  };

  // Also reset when playlist prop changes while dialog is open
  if (open && mode === "edit" && playlist && title !== playlist.title) {
    resetForm();
  }

  const createPlaylist = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.from("playlists").insert({
        title,
        description: description || null,
      });

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-playlists"] });
      toast({ title: "Playlist created", description: `"${title}" has been created.` });
      onOpenChange(false);
    },
    onError: (err) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const updatePlaylist = useMutation({
    mutationFn: async () => {
      if (!playlist) return;

      // The cover is left as it is: covers are set from outside (the studio or an agent over MCP).
      const { error } = await supabase
        .from("playlists")
        .update({
          title,
          description: description || null,
        })
        .eq("id", playlist.id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["admin-playlists"] });
      queryClient.invalidateQueries({ queryKey: ["playlists"] });
      toast({ title: "Playlist updated", description: `"${title}" has been updated.` });
      onOpenChange(false);
    },
    onError: (err) => {
      toast({ title: "Error", description: err.message, variant: "destructive" });
    },
  });

  const handleSave = () => {
    if (mode === "create") {
      createPlaylist.mutate();
    } else {
      updatePlaylist.mutate();
    }
  };

  const isPending = createPlaylist.isPending || updatePlaylist.isPending;

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{mode === "create" ? "Create Playlist" : "Edit Playlist"}</DialogTitle>
        </DialogHeader>
        <div className="space-y-4 py-4">
          <div>
            <Label>Title</Label>
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Evening Jazz"
            />
          </div>
          <div>
            <Label>Description</Label>
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Optional description..."
              rows={2}
            />
          </div>

          <Button
            onClick={handleSave}
            disabled={!title || isPending}
            className="w-full"
          >
            {isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            {mode === "create" ? "Create Playlist" : "Save Changes"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
