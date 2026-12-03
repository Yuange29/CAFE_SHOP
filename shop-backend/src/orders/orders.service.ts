import { DataSource } from 'typeorm';

import { ConflictException, Injectable } from '@nestjs/common';

import { CartService } from '../cart/cart.service';
import { CartItem } from '../cart/entities/cart-item.entity';

@Injectable()
export class OrdersService {
    constructor(
        private readonly dataSource: DataSource,
        private readonly cartService: CartService,
    ) {}

    async postOrder(userId: string) {
        return await this.dataSource.transaction(async (manager) => {
            //lock cart
            const cart = await this.cartService.lockCart(manager, userId);

            if (cart.items.length === 0)
                throw new ConflictException(
                    "Cart is empty, cannot place order",
                );

            const cartItem = await manager.find(CartItem, {
                where: { cartId: cart.id },
                relations: ["variant"],
                order: { id: "ASC" },
                lock: { mode: "pessimistic_write" },
            });
        });
    }
}
