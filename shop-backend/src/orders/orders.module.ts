import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";

import { CartService } from "../cart/cart.service";
import { ProductVariant } from "../product/enities/product-variant.entity";
import { Product } from "../product/enities/product.entity";
import { CustomerOrdersController } from "./controllers/customer-orders.controller";
import { StaffOrderController } from "./controllers/staff-order.controller";
import { Order } from "./entities/order.entity";
import { OrderCheckoutHelper } from "./helpers/orders.helper";
import { OrderQueryHelper } from "./helpers/query.helper";
import { StockHelper } from "./helpers/stock.helper";
import { CustomerOrdersService } from "./services/customer-orders.service";
import { StaffOrderService } from "./services/staff-order.service";

@Module({
    imports: [TypeOrmModule.forFeature([Order, Product, ProductVariant])],
    providers: [
        CustomerOrdersService,
        StaffOrderService,
        CartService,
        OrderCheckoutHelper,
        OrderQueryHelper,
        StockHelper,
    ],
    controllers: [CustomerOrdersController, StaffOrderController],
})
export class OrdersModule {}
