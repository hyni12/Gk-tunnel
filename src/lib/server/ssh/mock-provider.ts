import { db } from "../db";
import { hashPassword } from "../password";
import { ProviderError, type ProvisionInput, type SshAccountProvider } from "./provider";

/** Simulates a server using the MockSshUser table. Runs no commands at all. */
export class MockSshProvider implements SshAccountProvider {
  readonly name = "mock";
  readonly live = false;

  async createUser({ username, password, expiresAt, maxConnections }: ProvisionInput) {
    if (await db.mockSshUser.findUnique({ where: { username } })) {
      throw new ProviderError("exists", "That user already exists on the server");
    }
    await db.mockSshUser.create({ data: { username, expiresAt, maxConnections, passwordHash: await hashPassword(password) } });
  }
  async setPassword(username: string, password: string) {
    await this.update(username, { passwordHash: await hashPassword(password) });
  }
  async setLocked(username: string, locked: boolean) { await this.update(username, { locked }); }
  async setExpiry(username: string, expiresAt: Date) { await this.update(username, { expiresAt }); }
  async setConnectionLimit(username: string, maxConnections: number) { await this.update(username, { maxConnections }); }
  async deleteUser(username: string) {
    const { count } = await db.mockSshUser.deleteMany({ where: { username } });
    if (!count) throw new ProviderError("missing", "That user does not exist on the server");
  }
  async countConnections() { return null; }

  private async update(username: string, data: { passwordHash?: string; locked?: boolean; expiresAt?: Date; maxConnections?: number }) {
    const { count } = await db.mockSshUser.updateMany({ where: { username }, data });
    if (!count) throw new ProviderError("missing", "That user does not exist on the server");
  }
}
