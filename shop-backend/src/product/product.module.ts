import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { Category } from "../category/entities/category.entity";
import { ProductImage } from "./enities/product-image.entity";
import { ProductVariant } from "./enities/product-variant.entity";
import { Product } from "./enities/product.entity";
import { ProductController } from "./product.controller";
import { ImageService } from "./services/image.service";
import { ProductService } from "./services/product.service";
import { VariantService } from "./services/variant.service";

@Module({
    imports: [
        TypeOrmModule.forFeature([
            Category,
            Product,
            ProductVariant,
            ProductImage,
        ]),
    ],
    controllers: [ProductController],
    providers: [ProductService, VariantService, ImageService],
})
export class ProductModule {}
