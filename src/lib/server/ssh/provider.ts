/**
 * The only boundary between the web application and a server's user accounts.
 *
 * A real implementation must NOT give the web process root. It should send these
 * fixed, typed operations to a small privileged helper that re-validates them,
 * passes arguments without a shell, sends passwords on stdin, and only ever
 * touches users it created itself.
 */
export type ProvisionInput = { username: string; password: string; expiresAt: Date; maxConnections: number };

export type ServerUser = { username: string; locked: boolean; expiryDate: string | null; maxConnections: number | null };

export type SshSession = { username: string; pid: number; seconds: number };

export interface SshAccountProvider {
  readonly name: string;
  /** false = nothing happens on any real server. */
  readonly live: boolean;
  createUser(input: ProvisionInput): Promise<void>;
  setPassword(username: string, password: string): Promise<void>;
  setLocked(username: string, locked: boolean): Promise<void>;
  setExpiry(username: string, expiresAt: Date): Promise<void>;
  setConnectionLimit(username: string, maxConnections: number): Promise<void>;
  deleteUser(username: string): Promise<void>;
  /** Open authenticated SSH connections, measured on the server. */
  listSessions(username?: string): Promise<SshSession[]>;
  /** Closes every open connection of the user; returns how many. */
  disconnectUser(username: string): Promise<number>;
  /** Every account the server manages for us, as the server really has it. */
  listUsers(): Promise<ServerUser[]>;
  /** null = this provider cannot observe connections. */
  countConnections(username: string): Promise<number | null>;
}

export class ProviderError extends Error {
  constructor(readonly code: "exists" | "missing" | "failed" | "disabled", message: string) {
    super(message);
    this.name = "ProviderError";
  }
}
