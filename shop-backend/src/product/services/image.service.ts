import { DataSource } from "typeorm";

import {
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import { CreateProductImage } from "../dto/create-product-image.dto";
import { ProductImage } from "../enities/product-image.entity";
import { Product } from "../enities/product.entity";

const MAX_IMAGES_PER_PRODUCT = 20;

@Injectable()
export class ImageService {
    constructor(private readonly dataSource: DataSource) {}

    /**
     *new image for product
     * @param productId
     * @param dto : dto: {url belong to this product}
     * @param userId who add this image
     * @returns
     */
    async addNewImage(
        productId: string,
        dto: CreateProductImage,
        userId: string,
    ) {
        return await this.dataSource.transaction(async (manager) => {
            const product = await manager.exists(Product, {
                where: { id: productId },
                select: { id: true },
                lock: { mode: "pessimistic_write" },
            });
            if (!product) throw new NotFoundException("Product not found");

            const count = await manager.count(ProductImage, {
                where: { productId: productId },
            });
            if (count >= MAX_IMAGES_PER_PRODUCT)
                throw new ConflictException(
                    `A product can have at most ${MAX_IMAGES_PER_PRODUCT} images`,
                );

            const maxSort = await manager.maximum(ProductImage, "sortOrder", {
                productId,
            });

            const image = await manager.save(
                manager.create(ProductImage, {
                    productId,
                    url: dto.url,
                    sortOrder: (maxSort ?? -1) + 1,
                }),
            );

            await manager.update(Product, productId, { updatedBy: userId });
            return image;
        });
    }

    /**
     * remove image
     * @param productId
     * @param imageId
     * @param userId
     * @returns true/ false
     */
    async removeImage(productId: string, imageId: string, userId: string) {
        return await this.dataSource.transaction(async (manager) => {
            const product = await manager.exists(Product, {
                where: { id: productId },
                select: { id: true },
                lock: { mode: "pessimistic_write" },
            });
            if (!product) throw new NotFoundException("product not found");

            const image = await manager.findOne(ProductImage, {
                where: { id: imageId, productId },
                select: { id: true },
            });
            if (!image) throw new NotFoundException("Image not found");

            const count = await manager.count(ProductImage, {
                where: { productId },
            });
            if (count <= 1)
                throw new ConflictException(
                    "Product must have at least one image",
                );

            await manager.delete(ProductImage, { id: imageId, productId });
            await manager.update(Product, productId, { updatedBy: userId });

            return { deleted: true };
        });
    }
}
