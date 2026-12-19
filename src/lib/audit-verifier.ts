/**
 * Audit Ledger Hash-Chain Integrity Verification Service
 * Validates unbroken sequence continuity, recomputes SHA-256 links,
 * and validates Ed25519 digital signatures.
 */

import { prisma } from "./db";
import { computeEventHash, verifyEventSignature, getExportedPublicKey } from "./audit-crypto";

export interface IntegrityVerificationResult {
  valid: boolean;
  totalRecordsChecked: number;
  genesisSequence: number;
  latestSequence: number;
  brokenSequence?: number;
  brokenEntityId?: string;
  error?: string;
  checkedAt: string;
}

const AUDIT_VERIFY_SELECT = {
  id: true,
  sequenceNumber: true,
  schemaVersion: true,
  timestamp: true,
  actorId: true,
  actorRole: true,
  actorName: true,
  action: true,
  targetEntity: true,
  targetId: true,
  previousValues: true,
  newValues: true,
  previousHash: true,
  currentHash: true,
  signature: true,
  ipAddress: true,
  userAgent: true,
  reason: true,
} as const;

export async function verifyAuditChainIntegrity(options?: {
  maxRecords?: number;
  organizationId?: string | null;
}): Promise<IntegrityVerificationResult> {
  const nowStr = new Date().toISOString();
  const GENESIS_HASH =
    "GENESIS_ANCHOR_0000000000000000000000000000000000000000000000000000000000000000";

  const maxRecords = options?.maxRecords;
  const whereClause =
    options && "organizationId" in options ? { organizationId: options.organizationId ?? null } : undefined;
  let records: Array<any>;
  let isTailWindow = false;

  if (maxRecords && maxRecords > 0) {
    // Bounded O(1) verification for real-time health endpoints: verify genesis anchor + latest tail window
    const [genesisRows, tailDesc] = await Promise.all([
      prisma.auditLog.findMany({
        ...(whereClause ? { where: whereClause } : {}),
        orderBy: { sequenceNumber: "asc" },
        take: 1,
        select: AUDIT_VERIFY_SELECT,
      }),
      prisma.auditLog.findMany({
        ...(whereClause ? { where: whereClause } : {}),
        orderBy: { sequenceNumber: "desc" },
        take: maxRecords,
        select: AUDIT_VERIFY_SELECT,
      }),
    ]);

    if (genesisRows.length === 0) {
      return {
        valid: true,
        totalRecordsChecked: 0,
        genesisSequence: 0,
        latestSequence: 0,
        checkedAt: nowStr,
      };
    }

    const genesis = genesisRows[0];
    const tail = tailDesc.reverse();
    if (genesis.sequenceNumber !== 1 || genesis.previousHash !== GENESIS_HASH) {
      return {
        valid: false,
        totalRecordsChecked: 0,
        genesisSequence: genesis.sequenceNumber,
        latestSequence: tail[tail.length - 1]?.sequenceNumber ?? genesis.sequenceNumber,
        brokenSequence: genesis.sequenceNumber,
        brokenEntityId: genesis.id,
        error: `Genesis anchor mismatch: expected sequence #1 with genesis previousHash, found #${genesis.sequenceNumber}.`,
        checkedAt: nowStr,
      };
    }

    records = tail;
    isTailWindow = tail[0].sequenceNumber > 1;
  } else {
    records = await prisma.auditLog.findMany({
      ...(whereClause ? { where: whereClause } : {}),
      orderBy: { sequenceNumber: "asc" },
      select: AUDIT_VERIFY_SELECT,
    });
  }

  if (records.length === 0) {
    return {
      valid: true,
      totalRecordsChecked: 0,
      genesisSequence: 0,
      latestSequence: 0,
      checkedAt: nowStr,
    };
  }

  // Check 0: Verify genesis anchor to detect leading-record truncation
  if (!isTailWindow && (records[0].sequenceNumber !== 1 || records[0].previousHash !== GENESIS_HASH)) {
    return {
      valid: false,
      totalRecordsChecked: 0,
      genesisSequence: records[0].sequenceNumber,
      latestSequence: records[records.length - 1].sequenceNumber,
      brokenSequence: records[0].sequenceNumber,
      brokenEntityId: records[0].id,
      error: `Genesis anchor mismatch: expected sequence #1 with genesis previousHash, found #${records[0].sequenceNumber}.`,
      checkedAt: nowStr,
    };
  }

  let expectedSeq = records[0].sequenceNumber;
  let expectedPrevHash = records[0].previousHash;

  for (let i = 0; i < records.length; i++) {
    const record = records[i];

    // Check 1: Sequence number continuity
    if (record.sequenceNumber !== expectedSeq) {
      return {
        valid: false,
        totalRecordsChecked: i,
        genesisSequence: records[0].sequenceNumber,
        latestSequence: records[records.length - 1].sequenceNumber,
        brokenSequence: record.sequenceNumber,
        brokenEntityId: record.id,
        error: `Sequence gap detected: expected sequence #${expectedSeq}, but found #${record.sequenceNumber}.`,
        checkedAt: nowStr,
      };
    }

    // Check 2: Hash-chain link with previous record
    if (i > 0 && record.previousHash !== expectedPrevHash) {
      return {
        valid: false,
        totalRecordsChecked: i,
        genesisSequence: records[0].sequenceNumber,
        latestSequence: records[records.length - 1].sequenceNumber,
        brokenSequence: record.sequenceNumber,
        brokenEntityId: record.id,
        error: `Hash-chain broken at sequence #${record.sequenceNumber}: previousHash '${record.previousHash}' does not match prior record's currentHash '${expectedPrevHash}'.`,
        checkedAt: nowStr,
      };
    }

    // Check 3: Recompute SHA-256 hash for v2 records
    if (record.schemaVersion >= 2) {
      const recomputedHash = computeEventHash(
        {
          action: record.action,
          actorId: record.actorId,
          actorName: record.actorName,
          actorRole: record.actorRole,
          ipAddress: record.ipAddress,
          newValues: record.newValues,
          previousValues: record.previousValues,
          reason: record.reason,
          sequenceNumber: record.sequenceNumber,
          targetEntity: record.targetEntity,
          targetId: record.targetId,
          timestamp: record.timestamp,
          userAgent: record.userAgent,
        },
        record.previousHash
      );

      if (recomputedHash !== record.currentHash) {
        return {
          valid: false,
          totalRecordsChecked: i,
          genesisSequence: records[0].sequenceNumber,
          latestSequence: records[records.length - 1].sequenceNumber,
          brokenSequence: record.sequenceNumber,
          brokenEntityId: record.id,
          error: `Payload tampering detected at sequence #${record.sequenceNumber}: stored hash '${record.currentHash}' does not match recomputed SHA-256 hash '${recomputedHash}'.`,
          checkedAt: nowStr,
        };
      }

      // Check 4: Ed25519 digital signature verification
      const isSignatureValid = verifyEventSignature(record.currentHash, record.signature);
      if (!isSignatureValid) {
        return {
          valid: false,
          totalRecordsChecked: i,
          genesisSequence: records[0].sequenceNumber,
          latestSequence: records[records.length - 1].sequenceNumber,
          brokenSequence: record.sequenceNumber,
          brokenEntityId: record.id,
          error: `Cryptographic signature forgery detected at sequence #${record.sequenceNumber}: signature does not verify against public key.`,
          checkedAt: nowStr,
        };
      }
    }

    expectedPrevHash = record.currentHash;
    expectedSeq++;
  }

  return {
    valid: true,
    totalRecordsChecked: records.length,
    genesisSequence: records[0].sequenceNumber,
    latestSequence: records[records.length - 1].sequenceNumber,
    checkedAt: nowStr,
  };
}

export { getExportedPublicKey };
