-- DropForeignKey
ALTER TABLE `CartItem` DROP FOREIGN KEY `CartItem_cartId_fkey`;

-- DropIndex
DROP INDEX `CartItem_cartId_variantId_key` ON `CartItem`;

-- AlterTable
ALTER TABLE `CartItem` ADD COLUMN `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `OrderItem` ADD COLUMN `mockup` VARCHAR(32) NULL,
    ADD COLUMN `notes` TEXT NULL;

-- AlterTable
ALTER TABLE `Product` ADD COLUMN `minOrderQty` INTEGER NOT NULL DEFAULT 1,
    ADD COLUMN `mockup` VARCHAR(32) NULL;

-- CreateTable
CREATE TABLE `PrintArea` (
    `id` VARCHAR(191) NOT NULL,
    `productId` VARCHAR(191) NOT NULL,
    `side` VARCHAR(32) NOT NULL,
    `name` VARCHAR(64) NOT NULL,
    `x` INTEGER NOT NULL,
    `y` INTEGER NOT NULL,
    `w` INTEGER NOT NULL,
    `h` INTEGER NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,

    INDEX `PrintArea_productId_position_idx`(`productId`, `position`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `Artwork` (
    `id` VARCHAR(191) NOT NULL,
    `originalPath` VARCHAR(191) NOT NULL,
    `originalName` VARCHAR(191) NOT NULL,
    `mime` VARCHAR(64) NOT NULL,
    `bytes` INTEGER NOT NULL,
    `width` INTEGER NOT NULL,
    `height` INTEGER NOT NULL,
    `previewPath` VARCHAR(191) NOT NULL,
    `createdAt` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),

    INDEX `Artwork_createdAt_idx`(`createdAt`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `CartItemPrint` (
    `id` VARCHAR(191) NOT NULL,
    `cartItemId` VARCHAR(191) NOT NULL,
    `printAreaId` VARCHAR(191) NOT NULL,
    `artworkId` VARCHAR(191) NOT NULL,

    INDEX `CartItemPrint_cartItemId_idx`(`cartItemId`),
    INDEX `CartItemPrint_printAreaId_idx`(`printAreaId`),
    INDEX `CartItemPrint_artworkId_idx`(`artworkId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateTable
CREATE TABLE `OrderItemPrint` (
    `id` VARCHAR(191) NOT NULL,
    `orderItemId` VARCHAR(191) NOT NULL,
    `artworkId` VARCHAR(191) NULL,
    `side` VARCHAR(32) NOT NULL,
    `sideLabel` VARCHAR(64) NOT NULL,
    `placement` VARCHAR(64) NOT NULL,
    `x` INTEGER NOT NULL,
    `y` INTEGER NOT NULL,
    `w` INTEGER NOT NULL,
    `h` INTEGER NOT NULL,
    `previewPath` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,

    INDEX `OrderItemPrint_orderItemId_idx`(`orderItemId`),
    INDEX `OrderItemPrint_artworkId_idx`(`artworkId`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `CartItem_cartId_variantId_idx` ON `CartItem`(`cartId`, `variantId`);

-- AddForeignKey (the unique index it rode on is gone; the new index carries it)
ALTER TABLE `CartItem` ADD CONSTRAINT `CartItem_cartId_fkey` FOREIGN KEY (`cartId`) REFERENCES `Cart`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `PrintArea` ADD CONSTRAINT `PrintArea_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CartItemPrint` ADD CONSTRAINT `CartItemPrint_cartItemId_fkey` FOREIGN KEY (`cartItemId`) REFERENCES `CartItem`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CartItemPrint` ADD CONSTRAINT `CartItemPrint_printAreaId_fkey` FOREIGN KEY (`printAreaId`) REFERENCES `PrintArea`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `CartItemPrint` ADD CONSTRAINT `CartItemPrint_artworkId_fkey` FOREIGN KEY (`artworkId`) REFERENCES `Artwork`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderItemPrint` ADD CONSTRAINT `OrderItemPrint_orderItemId_fkey` FOREIGN KEY (`orderItemId`) REFERENCES `OrderItem`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `OrderItemPrint` ADD CONSTRAINT `OrderItemPrint_artworkId_fkey` FOREIGN KEY (`artworkId`) REFERENCES `Artwork`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
