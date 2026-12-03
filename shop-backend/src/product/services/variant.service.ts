import { DataSource, Not } from "typeorm";

import {
    BadRequestException,
    ConflictException,
    Injectable,
    NotFoundException,
} from "@nestjs/common";

import { ProductStatus } from "../../common/enums/product.enum";
import { uniqueViolationField } from "../../common/utils/db.util";
import { AdjustStockDto } from "../dto/adjust-variant.dto";
import { CreateProductVariant } from "../dto/create-product-variant.dto";
import { UpdateVariantDto } from "../dto/update-product-variant.dto";
import { ProductVariant } from "../enities/product-variant.entity";
import { Product } from "../enities/product.entity";

const MAX_VARIANTS_PER_PRODUCT = 50;

@Injectable()
export class VariantService {
    constructor(private readonly dataSource: DataSource) {}

    /**
     * manager update variant detail infomation
     * Require: role manager + permission: update variant
     * @param id variant id
     * @param dto UpdateProductDto
     * @param userId who update this product
     * @returns new variant infomation
     */
    async updateVariantDetail(
        id: string,
        dto: UpdateVariantDto,
        userId: string,
    ) {
        if (Object.keys(dto).length === 0)
            throw new BadRequestException("No fields to update");
        return await this.dataSource.transaction(async (manager) => {
            const variant = await manager.findOne(ProductVariant, {
                where: { id },
                lock: { mode: "pessimistic_write" },
            });
            if (!variant) throw new NotFoundException("Variant not found");

            if (dto.isActive == false && variant.isActive) {
                const product = await manager.findOneOrFail(Product, {
                    where: { id: variant.productId },
                    lock: { mode: "pessimistic_write" },
                });

                if (product.status == ProductStatus.ACTIVE) {
                    const ortherActive = await manager.count(ProductVariant, {
                        where: {
                            productId: variant.productId,
                            isActive: true,
                            id: Not(id),
                        },
                    });
                    if (ortherActive === 0)
                        throw new ConflictException(
                            "Can not deactive the last active variant of this product",
                        );
                }
            }

            if (dto.name !== undefined) variant.name = dto.name;
            if (dto.price !== undefined) variant.price = dto.price;
            if (dto.isActive !== undefined) variant.isActive = dto.isActive;
            variant.updateBy = userId;

            const saved = await manager.save(variant);

            await manager.update(Product, variant.productId, {
                updatedBy: userId,
            });

            return saved;
        });
    }

    /**
     * update stock
     * REQUIRED: role !== guest && customer
     * @param id variant id
     * @param userId user who update this variant
     * @param dto Adjust stocl dto
     * @returns variant info
     */
    async adjustVariantStock(id: string, userId: string, dto: AdjustStockDto) {
        return await this.dataSource.transaction(async (manager) => {
            const variant = await manager.findOne(ProductVariant, {
                where: { id },
                lock: { mode: "pessimistic_write" },
            });
            if (!variant) throw new NotFoundException("Variant not found");

            const next = variant.stockQuantity + dto.delta;
            if (next < 0) {
                throw new ConflictException(
                    `Insufficient stock:  ${variant.stockQuantity}, change ${dto.delta}`,
                );
            }

            variant.stockQuantity = next;
            variant.updateBy = userId;

            const saved = await manager.save(variant);
            await manager.update(Product, variant.productId, {
                updatedBy: userId,
            });
            return saved;
        });
    }

    /**
     * add new variant by product id
     * @param productId
     * @param dto : Creat Product variant
     * @param userId: user who created this variant == update this product
     * @returns new variant infomation
     */
    async addNewVariant(
        productId: string,
        dto: CreateProductVariant,
        userId: string,
    ) {
        try {
            return await this.dataSource.transaction(async (manager) => {
                const product = await manager.exists(Product, {
                    where: { id: productId },
                });
                if (!product) throw new NotFoundException("Product not found");

                const variantCount = await manager.count(ProductVariant, {
                    where: { productId },
                });
                if (variantCount >= MAX_VARIANTS_PER_PRODUCT)
                    throw new ConflictException(
                        `A product can have at most ${MAX_VARIANTS_PER_PRODUCT} variants`,
                    );

                const variant = await manager.save(
                    manager.create(ProductVariant, {
                        productId,
                        sku: dto.sku,
                        name: dto.name,
                        price: dto.price,
                        stockQuantity: dto.stockQuantity ?? 0,
                        isActive: dto.isActive ?? true,
                        updatedBy: userId,
                    }),
                );

                await manager.update(Product, productId, { updatedBy: userId });
                return variant;
            });
        } catch (error) {
            const field = uniqueViolationField(error);
            if (field)
                throw new BadRequestException(
                    `${field.toUpperCase()} already exist`,
                );
            throw new BadRequestException(error);
        }
    }
}
