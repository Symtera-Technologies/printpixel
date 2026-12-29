-- AlterTable
ALTER TABLE `AdminUser` ADD COLUMN `isActive` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `passwordChangedAt` DATETIME(3) NULL;
