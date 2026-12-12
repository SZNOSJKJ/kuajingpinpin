-- CreateEnum
CREATE TYPE "Role" AS ENUM ('SELLER', 'ADMIN', 'CS');

-- CreateEnum
CREATE TYPE "ShipmentStatus" AS ENUM ('DRAFT', 'PENDING_REVIEW', 'MATCHED', 'LOCKED', 'CLOSED');

-- CreateEnum
CREATE TYPE "MatchStatus" AS ENUM ('APPLYING', 'CONFIRMED', 'FEE_PENDING', 'FEE_PAID', 'IN_TRANSIT', 'ARRIVED', 'DELIVERED', 'CANCELLED');

-- CreateEnum
CREATE TYPE "PayType" AS ENUM ('PLATFORM_FEE', 'FREIGHT');

-- CreateEnum
CREATE TYPE "PayStatus" AS ENUM ('UNPAID', 'PAID', 'FAILED');

-- CreateEnum
CREATE TYPE "DraftStatus" AS ENUM ('DRAFT', 'NEEDS_REVIEW', 'CONFIRMED', 'REJECTED');

-- CreateEnum
CREATE TYPE "SyncMode" AS ENUM ('WEBHOOK', 'PULL', 'FILE', 'MANUAL');

-- CreateEnum
CREATE TYPE "AuditResult" AS ENUM ('PASS', 'SUSPECT', 'FALSE');

-- CreateEnum
CREATE TYPE "AuditTrigger" AS ENUM ('SPOT_CHECK', 'SIGNAL', 'COMPLAINT');

-- CreateEnum
CREATE TYPE "PenaltyType" AS ENUM ('PENALTY', 'COMPENSATION');

-- CreateEnum
CREATE TYPE "PenaltyStatus" AS ENUM ('PENDING', 'PAID', 'WAIVED', 'APPEALING');

-- CreateEnum
CREATE TYPE "ConvStatus" AS ENUM ('OPEN', 'SERVING', 'CLOSED');

-- CreateEnum
CREATE TYPE "SenderRole" AS ENUM ('SELLER', 'CS', 'SYSTEM');

-- CreateEnum
CREATE TYPE "CsStatus" AS ENUM ('ONLINE', 'AWAY', 'OFFLINE');

-- CreateTable
CREATE TABLE "User" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password" TEXT NOT NULL,
    "role" "Role" NOT NULL DEFAULT 'SELLER',
    "company" TEXT,
    "verified" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "User_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Country" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameCn" TEXT NOT NULL,
    "nameEn" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "Country_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "OriginCity" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "nameCn" TEXT NOT NULL,
    "shortName" TEXT NOT NULL,
    "province" TEXT NOT NULL,
    "pinyin" TEXT NOT NULL,
    "active" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "OriginCity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Forwarder" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contact" TEXT,
    "source" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "submittedBy" TEXT,
    "remark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Forwarder_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Channel" (
    "id" TEXT NOT NULL,
    "forwarderId" TEXT NOT NULL,
    "countryId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "divisor" DECIMAL(10,2) NOT NULL,
    "transitDays" TEXT,
    "source" TEXT NOT NULL DEFAULT 'PLATFORM',
    "priceTiers" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Channel_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceList" (
    "id" TEXT NOT NULL,
    "channelId" TEXT,
    "filePath" TEXT NOT NULL,
    "fileHash" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'SELLER',
    "parseStatus" TEXT NOT NULL DEFAULT 'PENDING',
    "parsedJson" JSONB,
    "version" INTEGER NOT NULL DEFAULT 1,
    "effectiveAt" TIMESTAMP(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "reviewedBy" TEXT,
    "uploadedBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceList_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ChannelDraft" (
    "id" TEXT NOT NULL,
    "priceListId" TEXT NOT NULL,
    "forwarderName" JSONB NOT NULL,
    "name" TEXT,
    "countryName" JSONB NOT NULL,
    "divisor" DECIMAL(10,2),
    "transitDays" TEXT,
    "priceTiers" JSONB,
    "validFrom" TIMESTAMP(3),
    "validTo" TIMESTAMP(3),
    "fieldConfidence" JSONB NOT NULL,
    "sourceRefs" JSONB NOT NULL,
    "fingerprint" TEXT NOT NULL,
    "sensitiveAllowed" BOOLEAN DEFAULT false,
    "riskFlag" TEXT,
    "status" "DraftStatus" NOT NULL DEFAULT 'DRAFT',
    "rejectReason" TEXT,
    "confirmedBy" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ChannelDraft_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SensitiveGoods" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "aliases" JSONB,
    "remark" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SensitiveGoods_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Shipment" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "countryId" TEXT NOT NULL,
    "originCityId" TEXT NOT NULL,
    "productName" TEXT NOT NULL,
    "pieces" INTEGER NOT NULL,
    "lengthCm" DECIMAL(8,2) NOT NULL,
    "widthCm" DECIMAL(8,2) NOT NULL,
    "heightCm" DECIMAL(8,2) NOT NULL,
    "grossWeightKg" DECIMAL(10,2) NOT NULL,
    "volumeWeightKg" DECIMAL(10,2) NOT NULL,
    "chargeableKg" DECIMAL(10,2) NOT NULL,
    "originalFreight" DECIMAL(14,2) NOT NULL,
    "declaredValue" DECIMAL(14,2),
    "priceListId" TEXT NOT NULL,
    "departDate" TIMESTAMP(3) NOT NULL,
    "deadline" TIMESTAMP(3),
    "status" "ShipmentStatus" NOT NULL DEFAULT 'DRAFT',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Shipment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Match" (
    "id" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "status" "MatchStatus" NOT NULL DEFAULT 'APPLYING',
    "forwarderId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "countryId" TEXT NOT NULL,
    "originCityId" TEXT NOT NULL,
    "freightTotal" DECIMAL(14,2) NOT NULL,
    "unitPrice" DECIMAL(14,4),
    "savingChargeKg" DECIMAL(10,2),
    "savingTotal" DECIMAL(14,2) NOT NULL,
    "platformFee" DECIMAL(14,2) NOT NULL,
    "arrivedAt" TIMESTAMP(3),
    "lockedForPickup" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Match_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchParty" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "originalFreight" DECIMAL(14,2) NOT NULL,
    "netSaving" DECIMAL(14,2) NOT NULL,
    "payFreight" DECIMAL(14,2) NOT NULL,
    "payPlatform" DECIMAL(14,2) NOT NULL,
    "confirmedAt" TIMESTAMP(3),

    CONSTRAINT "MatchParty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "FeeSnapshot" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "payload" JSONB NOT NULL,
    "formula" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "FeeSnapshot_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Payment" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" "PayType" NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" "PayStatus" NOT NULL DEFAULT 'UNPAID',
    "channelRef" TEXT,
    "paidAt" TIMESTAMP(3),

    CONSTRAINT "Payment_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackingEvent" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "node" TEXT NOT NULL,
    "rawNode" TEXT,
    "occurredAt" TIMESTAMP(3) NOT NULL,
    "location" TEXT,
    "source" TEXT NOT NULL,
    "externalEventId" TEXT,
    "trackingNo" TEXT,
    "outOfOrder" BOOLEAN NOT NULL DEFAULT false,
    "internalRemark" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TrackingEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ForwarderApiConfig" (
    "id" TEXT NOT NULL,
    "forwarderId" TEXT NOT NULL,
    "mode" "SyncMode" NOT NULL DEFAULT 'WEBHOOK',
    "baseUrl" TEXT,
    "authType" TEXT NOT NULL,
    "credentialEnc" TEXT,
    "signFields" JSONB,
    "fieldMapping" JSONB,
    "pullIntervalMin" INTEGER NOT NULL DEFAULT 30,
    "active" BOOLEAN NOT NULL DEFAULT false,
    "lastSyncAt" TIMESTAMP(3),
    "lastFailAt" TIMESTAMP(3),
    "failCount" INTEGER NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ForwarderApiConfig_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "MatchTrackingRef" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "forwarderId" TEXT NOT NULL,
    "trackingNo" TEXT NOT NULL,

    CONSTRAINT "MatchTrackingRef_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "NodeMapping" (
    "id" TEXT NOT NULL,
    "forwarderId" TEXT NOT NULL,
    "rawNode" TEXT NOT NULL,
    "stdNode" TEXT NOT NULL,
    "remark" TEXT,

    CONSTRAINT "NodeMapping_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "TrackingSyncLog" (
    "id" TEXT NOT NULL,
    "forwarderId" TEXT NOT NULL,
    "matchId" TEXT,
    "mode" TEXT NOT NULL,
    "requestAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "httpStatus" INTEGER,
    "parsedCount" INTEGER NOT NULL DEFAULT 0,
    "acceptedCount" INTEGER NOT NULL DEFAULT 0,
    "errorMsg" TEXT,

    CONSTRAINT "TrackingSyncLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Insurance" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "policyNo" TEXT NOT NULL,
    "amount" DECIMAL(14,2) NOT NULL,
    "startAt" TIMESTAMP(3) NOT NULL,
    "endAt" TIMESTAMP(3) NOT NULL,
    "insurerName" TEXT NOT NULL,
    "coverage" TEXT NOT NULL,
    "externalPolicyId" TEXT,
    "fileUrl" TEXT,
    "fileSource" TEXT NOT NULL DEFAULT 'AUTO',
    "fileFetchedAt" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Insurance_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "PriceAudit" (
    "id" TEXT NOT NULL,
    "shipmentId" TEXT NOT NULL,
    "trigger" "AuditTrigger" NOT NULL,
    "declared" DECIMAL(14,2) NOT NULL,
    "reference" DECIMAL(14,2) NOT NULL,
    "devRate" DECIMAL(6,4) NOT NULL,
    "priceListId" TEXT,
    "result" "AuditResult" NOT NULL DEFAULT 'PASS',
    "evidenceUrls" JSONB,
    "reviewedBy" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "PriceAudit_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Penalty" (
    "id" TEXT NOT NULL,
    "matchId" TEXT NOT NULL,
    "partyId" TEXT NOT NULL,
    "type" "PenaltyType" NOT NULL,
    "basis" TEXT NOT NULL,
    "baseAmount" DECIMAL(14,2) NOT NULL,
    "multiplier" DECIMAL(6,2) NOT NULL DEFAULT 2,
    "amount" DECIMAL(14,2) NOT NULL,
    "status" "PenaltyStatus" NOT NULL DEFAULT 'PENDING',
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Penalty_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Conversation" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "matchId" TEXT,
    "subject" TEXT NOT NULL,
    "status" "ConvStatus" NOT NULL DEFAULT 'OPEN',
    "skillTag" TEXT NOT NULL DEFAULT 'GENERAL',
    "priority" INTEGER NOT NULL DEFAULT 3,
    "assignedCsId" TEXT,
    "assignedAt" TIMESTAMP(3),
    "csOffline" BOOLEAN NOT NULL DEFAULT false,
    "lastMessageAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Conversation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "Message" (
    "id" TEXT NOT NULL,
    "conversationId" TEXT NOT NULL,
    "senderId" TEXT NOT NULL,
    "senderRole" "SenderRole" NOT NULL,
    "content" TEXT NOT NULL,
    "attachments" JSONB,
    "clientMsgId" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "Message_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "CsAgent" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "status" "CsStatus" NOT NULL DEFAULT 'OFFLINE',
    "skillTags" TEXT[],
    "maxConcurrent" INTEGER NOT NULL DEFAULT 8,
    "servingCount" INTEGER NOT NULL DEFAULT 0,
    "maxTodayAssigned" INTEGER NOT NULL DEFAULT 40,
    "todayAssigned" INTEGER NOT NULL DEFAULT 0,
    "lastAssignedAt" TIMESTAMP(3),
    "lastServedSellerIds" JSONB,
    "shiftStart" TEXT,
    "shiftEnd" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "CsAgent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
    "id" TEXT NOT NULL,
    "actorId" TEXT NOT NULL,
    "actorRole" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "targetType" TEXT NOT NULL,
    "targetId" TEXT NOT NULL,
    "detail" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "User_email_key" ON "User"("email");

-- CreateIndex
CREATE UNIQUE INDEX "Country_code_key" ON "Country"("code");

-- CreateIndex
CREATE UNIQUE INDEX "OriginCity_code_key" ON "OriginCity"("code");

-- CreateIndex
CREATE INDEX "OriginCity_pinyin_idx" ON "OriginCity"("pinyin");

-- CreateIndex
CREATE INDEX "OriginCity_province_idx" ON "OriginCity"("province");

-- CreateIndex
CREATE UNIQUE INDEX "Channel_forwarderId_name_countryId_key" ON "Channel"("forwarderId", "name", "countryId");

-- CreateIndex
CREATE UNIQUE INDEX "PriceList_fileHash_key" ON "PriceList"("fileHash");

-- CreateIndex
CREATE UNIQUE INDEX "SensitiveGoods_name_key" ON "SensitiveGoods"("name");

-- CreateIndex
CREATE INDEX "SensitiveGoods_active_idx" ON "SensitiveGoods"("active");

-- CreateIndex
CREATE INDEX "Shipment_status_idx" ON "Shipment"("status");

-- CreateIndex
CREATE INDEX "Shipment_channelId_countryId_originCityId_idx" ON "Shipment"("channelId", "countryId", "originCityId");

-- CreateIndex
CREATE UNIQUE INDEX "Match_code_key" ON "Match"("code");

-- CreateIndex
CREATE INDEX "Match_status_idx" ON "Match"("status");

-- CreateIndex
CREATE UNIQUE INDEX "MatchParty_shipmentId_key" ON "MatchParty"("shipmentId");

-- CreateIndex
CREATE INDEX "MatchParty_matchId_idx" ON "MatchParty"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "Payment_matchId_userId_type_key" ON "Payment"("matchId", "userId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "TrackingEvent_externalEventId_key" ON "TrackingEvent"("externalEventId");

-- CreateIndex
CREATE INDEX "TrackingEvent_matchId_occurredAt_idx" ON "TrackingEvent"("matchId", "occurredAt");

-- CreateIndex
CREATE UNIQUE INDEX "ForwarderApiConfig_forwarderId_key" ON "ForwarderApiConfig"("forwarderId");

-- CreateIndex
CREATE INDEX "MatchTrackingRef_matchId_idx" ON "MatchTrackingRef"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "MatchTrackingRef_forwarderId_trackingNo_key" ON "MatchTrackingRef"("forwarderId", "trackingNo");

-- CreateIndex
CREATE UNIQUE INDEX "NodeMapping_forwarderId_rawNode_key" ON "NodeMapping"("forwarderId", "rawNode");

-- CreateIndex
CREATE INDEX "TrackingSyncLog_forwarderId_requestAt_idx" ON "TrackingSyncLog"("forwarderId", "requestAt");

-- CreateIndex
CREATE UNIQUE INDEX "Insurance_matchId_key" ON "Insurance"("matchId");

-- CreateIndex
CREATE UNIQUE INDEX "Insurance_externalPolicyId_key" ON "Insurance"("externalPolicyId");

-- CreateIndex
CREATE INDEX "Conversation_userId_status_idx" ON "Conversation"("userId", "status");

-- CreateIndex
CREATE INDEX "Conversation_assignedCsId_status_idx" ON "Conversation"("assignedCsId", "status");

-- CreateIndex
CREATE INDEX "Conversation_status_priority_createdAt_idx" ON "Conversation"("status", "priority", "createdAt");

-- CreateIndex
CREATE INDEX "Message_conversationId_createdAt_idx" ON "Message"("conversationId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "Message_conversationId_clientMsgId_key" ON "Message"("conversationId", "clientMsgId");

-- CreateIndex
CREATE UNIQUE INDEX "CsAgent_userId_key" ON "CsAgent"("userId");

-- CreateIndex
CREATE INDEX "CsAgent_status_idx" ON "CsAgent"("status");

-- CreateIndex
CREATE INDEX "AuditLog_targetType_targetId_idx" ON "AuditLog"("targetType", "targetId");

-- AddForeignKey
ALTER TABLE "Channel" ADD CONSTRAINT "Channel_forwarderId_fkey" FOREIGN KEY ("forwarderId") REFERENCES "Forwarder"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Channel" ADD CONSTRAINT "Channel_countryId_fkey" FOREIGN KEY ("countryId") REFERENCES "Country"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "PriceList" ADD CONSTRAINT "PriceList_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ChannelDraft" ADD CONSTRAINT "ChannelDraft_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_channelId_fkey" FOREIGN KEY ("channelId") REFERENCES "Channel"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_originCityId_fkey" FOREIGN KEY ("originCityId") REFERENCES "OriginCity"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Shipment" ADD CONSTRAINT "Shipment_priceListId_fkey" FOREIGN KEY ("priceListId") REFERENCES "PriceList"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchParty" ADD CONSTRAINT "MatchParty_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchParty" ADD CONSTRAINT "MatchParty_shipmentId_fkey" FOREIGN KEY ("shipmentId") REFERENCES "Shipment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "MatchParty" ADD CONSTRAINT "MatchParty_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "FeeSnapshot" ADD CONSTRAINT "FeeSnapshot_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Payment" ADD CONSTRAINT "Payment_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "TrackingEvent" ADD CONSTRAINT "TrackingEvent_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Insurance" ADD CONSTRAINT "Insurance_matchId_fkey" FOREIGN KEY ("matchId") REFERENCES "Match"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Conversation" ADD CONSTRAINT "Conversation_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "Message" ADD CONSTRAINT "Message_conversationId_fkey" FOREIGN KEY ("conversationId") REFERENCES "Conversation"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "CsAgent" ADD CONSTRAINT "CsAgent_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
