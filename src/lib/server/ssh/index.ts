import { DisabledSshProvider } from "./disabled-provider";
import { MockSshProvider } from "./mock-provider";
import type { SshAccountProvider } from "./provider";

/** Only the mock exists; live server operations are not implemented. */
export function getSshProvider(): SshAccountProvider {
  return (process.env.SSH_PROVIDER || "mock") === "mock" ? new MockSshProvider() : new DisabledSshProvider();
}
