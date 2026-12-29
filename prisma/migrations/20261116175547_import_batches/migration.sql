-- CreateTable
CREATE TABLE `ImportBatch` (
    `id` VARCHAR(191) NOT NULL,
    `kind` VARCHAR(191) NOT NULL,
    `source` VARCHAR(191) NOT NULL DEFAULT 'csv-woocommerce',
    `filename` VARCHAR(191) NOT NULL,
    `storagePath` VARCHAR(191) NULL,
    `status` VARCHAR(191) NOT NULL,
    `mapping` TEXT NULL,
    `options` TEXT NULL,
    `totalRows` INTEGER NOT NULL DEFAULT 0,
    `doneRows` INTEGER NOT NULL DEFAULT 0,
    `created` INTEGER NOT NULL DEFAULT 0,
    `updated` INTEGER NOT NULL DEFAULT 0,
    `skipped` INTEGER NOT NULL DEFAULT 0,
    `failed` INTEGER NOT NULL DEFAULT 0,
    `imageTotal` INTEGER NOT NULL DEFAULT 0,
    `imageDone` INTEGER NOT NULL DEFAULT 0,
    `imageFailed` INTEGER NOT NULL DEFAULT 0,
    `startedById` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `finishedAt` DATETIME(3) NULL,

    INDEX `ImportBatch_kind_status_idx`(`kind`, `status`),
    INDEX `ImportBatch_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `ImportRow` (
    `id` VARCHAR(191) NOT NULL,
    `batchId` VARCHAR(191) NOT NULL,
    `rowNumber` INTEGER NOT NULL,
    `sourceRef` VARCHAR(191) NOT NULL,
    `targetId` VARCHAR(191) NULL,
    `outcome` VARCHAR(191) NOT NULL,
    `message` TEXT NULL,
    `claimToken` VARCHAR(191) NULL,

    INDEX `ImportRow_batchId_outcome_idx`(`batchId`, `outcome`),
    INDEX `ImportRow_batchId_rowNumber_idx`(`batchId`, `rowNumber`),
    INDEX `ImportRow_batchId_sourceRef_idx`(`batchId`, `sourceRef`),
    INDEX `ImportRow_batchId_claimToken_idx`(`batchId`, `claimToken`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ImportRow` ADD CONSTRAINT `ImportRow_batchId_fkey` FOREIGN KEY (`batchId`) REFERENCES `ImportBatch`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
