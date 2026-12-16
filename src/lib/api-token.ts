// Tokens for the MCP door (`/mcp`). A token is made in the browser and shown once;
// the backend only ever sees its SHA-256 (table `api_tokens`, column `token_hash`).

export const TOKEN_PREFIX = "ssp_";
export const TOKEN_RANDOM_LENGTH = 40;
/** How many leading characters of a token are kept in clear text to recognise it by. */
export const TOKEN_SHOWN_PREFIX_LENGTH = 10;

// Letters and digits only: URL-safe, and a double-click selects the whole token.
const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789";

/** `ssp_` + 40 random URL-safe characters from the browser's secure random source. */
export function generateApiToken(): string {
  // Bytes at or above the largest multiple of the alphabet's length are thrown away,
  // so every character is equally likely.
  const limit = 256 - (256 % ALPHABET.length);
  let random = "";
  while (random.length < TOKEN_RANDOM_LENGTH) {
    const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_RANDOM_LENGTH));
    for (const byte of bytes) {
      if (byte < limit && random.length < TOKEN_RANDOM_LENGTH) {
        random += ALPHABET[byte % ALPHABET.length];
      }
    }
  }
  return TOKEN_PREFIX + random;
}

/** Lower-case hex SHA-256 of a text – what is stored as `token_hash`. */
export async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

/** The part of a token that is stored in clear text (`prefix`). */
export function tokenPrefix(token: string): string {
  return token.slice(0, TOKEN_SHOWN_PREFIX_LENGTH);
}
