-- CreateEnum
CREATE TYPE "BusinessMembershipRole" AS ENUM ('OWNER', 'BUYER', 'APPROVER');

-- CreateEnum
CREATE TYPE "BusinessMembershipStatus" AS ENUM ('ACTIVE', 'REVOKED');

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BusinessAuditEventType" ADD VALUE 'PRICING_RULE_UPDATED';
ALTER TYPE "BusinessAuditEventType" ADD VALUE 'MEMBERSHIP_ADDED';
ALTER TYPE "BusinessAuditEventType" ADD VALUE 'MEMBERSHIP_REVOKED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BusinessDocumentReviewStatus" ADD VALUE 'UPLOADED';
ALTER TYPE "BusinessDocumentReviewStatus" ADD VALUE 'UNDER_REVIEW';
ALTER TYPE "BusinessDocumentReviewStatus" ADD VALUE 'VERIFIED';
ALTER TYPE "BusinessDocumentReviewStatus" ADD VALUE 'REPLACED';
ALTER TYPE "BusinessDocumentReviewStatus" ADD VALUE 'EXPIRED';

-- AlterEnum
-- This migration adds more than one value to an enum.
-- With PostgreSQL versions 11 and earlier, this is not possible
-- in a single migration. This can be worked around by creating
-- multiple migrations, each migration adding only one value to
-- the enum.


ALTER TYPE "BusinessDocumentType" ADD VALUE 'SHOP_ESTABLISHMENT_DOCUMENT';
ALTER TYPE "BusinessDocumentType" ADD VALUE 'OTHER_SUPPORTING_DOCUMENT';

-- AlterTable
ALTER TABLE "business_documents" ADD COLUMN     "expiry_date" DATE;

-- AlterTable
ALTER TABLE "business_price_history" ADD COLUMN     "previous_max_quantity" INTEGER,
ADD COLUMN     "previous_min_quantity" INTEGER;

-- CreateTable
CREATE TABLE "business_user_memberships" (
    "id" UUID NOT NULL,
    "business_profile_id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "membership_role" "BusinessMembershipRole" NOT NULL DEFAULT 'BUYER',
    "membership_status" "BusinessMembershipStatus" NOT NULL DEFAULT 'ACTIVE',
    "granted_permissions" TEXT[] DEFAULT ARRAY[]::TEXT[],
    "created_by_user_id" UUID NOT NULL,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),

    CONSTRAINT "business_user_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "business_user_memberships_user_id_membership_status_idx" ON "business_user_memberships"("user_id", "membership_status");

-- CreateIndex
CREATE UNIQUE INDEX "business_user_memberships_business_profile_id_user_id_key" ON "business_user_memberships"("business_profile_id", "user_id");

-- AddForeignKey
ALTER TABLE "business_user_memberships" ADD CONSTRAINT "business_user_memberships_business_profile_id_fkey" FOREIGN KEY ("business_profile_id") REFERENCES "business_profiles"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_user_memberships" ADD CONSTRAINT "business_user_memberships_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_user_memberships" ADD CONSTRAINT "business_user_memberships_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

