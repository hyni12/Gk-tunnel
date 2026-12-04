CREATE TABLE "SshAccount" (
    "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
    "username" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "suspended" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" DATETIME NOT NULL,
    "bandwidthLimitMb" INTEGER CHECK ("bandwidthLimitMb" IS NULL OR "bandwidthLimitMb" > 0),
    "maxConnections" INTEGER NOT NULL CHECK ("maxConnections" BETWEEN 1 AND 100),
    "passwordChangedAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);
CREATE UNIQUE INDEX "SshAccount_username_key" ON "SshAccount"("username");
CREATE INDEX "SshAccount_expiresAt_idx" ON "SshAccount"("expiresAt");

CREATE TABLE "MockSshUser" (
    "username" TEXT NOT NULL PRIMARY KEY,
    "passwordHash" TEXT NOT NULL,
    "locked" BOOLEAN NOT NULL DEFAULT false,
    "expiresAt" DATETIME NOT NULL,
    "maxConnections" INTEGER NOT NULL
);
