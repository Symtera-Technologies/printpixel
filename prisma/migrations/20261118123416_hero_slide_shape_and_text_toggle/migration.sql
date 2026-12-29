-- AlterTable
ALTER TABLE `HeroSlide` ADD COLUMN `imageHeight` INTEGER NULL,
    ADD COLUMN `imageWidth` INTEGER NULL,
    ADD COLUMN `showText` BOOLEAN NOT NULL DEFAULT true;
