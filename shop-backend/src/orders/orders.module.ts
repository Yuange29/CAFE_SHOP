import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { CartService } from "../cart/cart.service";
import { ProductVariant } from "../product/enities/product-variant.entity";
import { Product } from "../product/enities/product.entity";
import { Order } from "./entities/order.entity";
import { OrdersController } from "./orders.controller";
import { OrderCheckoutHelper } from "./orders.helper";
import { OrdersService } from "./orders.service";

@Module({
    imports: [TypeOrmModule.forFeature([Order, Product, ProductVariant])],
    providers: [OrdersService, CartService, OrderCheckoutHelper],
    controllers: [OrdersController],
})
export class OrdersModule {}
