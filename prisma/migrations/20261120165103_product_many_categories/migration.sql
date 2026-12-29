-- A product may now sit in several categories.
--
-- Order matters here and the generated diff had it the other way round: it
-- dropped Product.categoryId first, which would have thrown away every
-- assignment in the shop. The table is created, the existing single category
-- copied into it as position 0 -- the main one -- and only then is the old
-- column removed.

-- CreateTable
CREATE TABLE `ProductCategory` (
    `productId` VARCHAR(191) NOT NULL,
    `categoryId` VARCHAR(191) NOT NULL,
    `position` INTEGER NOT NULL DEFAULT 0,

    INDEX `ProductCategory_categoryId_idx`(`categoryId`),
    INDEX `ProductCategory_productId_position_idx`(`productId`, `position`),
    PRIMARY KEY (`productId`, `categoryId`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AddForeignKey
ALTER TABLE `ProductCategory` ADD CONSTRAINT `ProductCategory_productId_fkey` FOREIGN KEY (`productId`) REFERENCES `Product`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `ProductCategory` ADD CONSTRAINT `ProductCategory_categoryId_fkey` FOREIGN KEY (`categoryId`) REFERENCES `Category`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- Carry the existing assignments over as each product's main category.
INSERT INTO `ProductCategory` (`productId`, `categoryId`, `position`)
SELECT `id`, `categoryId`, 0 FROM `Product` WHERE `categoryId` IS NOT NULL;

-- DropForeignKey
ALTER TABLE `Product` DROP FOREIGN KEY `Product_categoryId_fkey`;

-- DropIndex
DROP INDEX `Product_categoryId_status_idx` ON `Product`;

-- AlterTable
ALTER TABLE `Product` DROP COLUMN `categoryId`;
