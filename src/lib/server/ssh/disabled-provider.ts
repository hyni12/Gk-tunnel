import { ProviderError, type SshAccountProvider } from "./provider";

/** Used for any unsupported SSH_PROVIDER value: pages still load, every change is refused. */
export class DisabledSshProvider implements SshAccountProvider {
  readonly name = "disabled";
  readonly live = false;
  private async refuse(): Promise<never> {
    throw new ProviderError("disabled", "Account changes are disabled: SSH_PROVIDER is not set to a supported value.");
  }
  createUser() { return this.refuse(); }
  setPassword() { return this.refuse(); }
  setLocked() { return this.refuse(); }
  setExpiry() { return this.refuse(); }
  setConnectionLimit() { return this.refuse(); }
  deleteUser() { return this.refuse(); }
  async listSessions() { return []; }
  disconnectUser() { return this.refuse(); }
  setQuota() { return this.refuse(); }
  resetUsage() { return this.refuse(); }
  async getUsage() { return null; }
  listUsers() { return this.refuse(); }
  async countConnections() { return null; }
}
