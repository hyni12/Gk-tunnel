import { DisabledSshProvider } from "./disabled-provider";
import { HelperSshProvider } from "./helper-provider";
import type { SshAccountProvider } from "./provider";

/** SSH_PROVIDER=helper uses the real server helper. Anything else refuses every change. */
export function getSshProvider(): SshAccountProvider {
  return process.env.SSH_PROVIDER === "helper" ? new HelperSshProvider() : new DisabledSshProvider();
}
