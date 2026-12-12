-- CreateTable
CREATE TABLE "WebhookSignature" (
    "id" TEXT NOT NULL,
    "forwarderId" TEXT NOT NULL,
    "signature" TEXT NOT NULL,
    "receivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "WebhookSignature_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "UnknownTrackingEvent" (
    "id" TEXT NOT NULL,
    "forwarderId" TEXT NOT NULL,
    "trackingNo" TEXT NOT NULL,
    "rawNode" TEXT NOT NULL,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "externalEventId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),
    "resolvedMatchId" TEXT,

    CONSTRAINT "UnknownTrackingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackingWorkOrder" (
    "id" TEXT NOT NULL,
    "forwarderId" TEXT NOT NULL,
    "type" TEXT NOT NULL DEFAULT 'CIRCUIT_BREAKER',
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "TrackingWorkOrder_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "WebhookSignature_signature_key" ON "WebhookSignature"("signature");

-- CreateIndex
CREATE INDEX "WebhookSignature_expiresAt_idx" ON "WebhookSignature"("expiresAt");

-- CreateIndex
CREATE INDEX "UnknownTrackingEvent_forwarderId_resolvedAt_idx" ON "UnknownTrackingEvent"("forwarderId", "resolvedAt");

-- CreateIndex
CREATE UNIQUE INDEX "UnknownTrackingEvent_forwarderId_trackingNo_rawNode_occurre_key" ON "UnknownTrackingEvent"("forwarderId", "trackingNo", "rawNode", "occurredAt");

-- CreateIndex
CREATE INDEX "TrackingWorkOrder_forwarderId_status_idx" ON "TrackingWorkOrder"("forwarderId", "status");
