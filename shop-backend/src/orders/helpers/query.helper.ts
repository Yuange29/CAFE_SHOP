import { EntityManager } from "typeorm";

import { Injectable, NotFoundException } from "@nestjs/common";

import { ListQueueOrdersDto } from "../dto/list-queue-order.dto";
import { OrderItem } from "../entities/order-item.entity";
import { Order } from "../entities/order.entity";
import { OrderStatus, QueueSort } from "../enum/orders.enum";

@Injectable()
export class OrderQueryHelper {
    async customerOrderList(manager: EntityManager, userId: string) {}

    // list order by dto: condition avalable for staff
    async staffListOrder(
        manager: EntityManager,
        where: {
            orderStatus: OrderStatus;
            prepareConfirmedBy?: string;
        },
        { page, limit, sort }: ListQueueOrdersDto,
    ) {
        const [orders, total] = await manager.findAndCount(Order, {
            where,
            select: {
                id: true,
                orderCode: true,
                createDate: true,
                total: true,
                paymentMethod: true,
                shippingRecipientName: true,
                shippingProvince: true,
                customerNote: true,
            },
            order: {
                createDate: sort === QueueSort.NEWEST ? "DESC" : "ASC",
                id: "asc",
            },
            skip: (page - 1) * limit,
            take: limit,
        });

        const ids = orders.map((o) => o.id);
        const sums = ids.length
            ? await manager
                  .getRepository(OrderItem)
                  .createQueryBuilder("i")
                  .select("i.orderId", "orderId")
                  .addSelect("COUNT(*)", "lines")
                  .addSelect("SUM(i.quantity", "quantity")
                  .where("i.orderId IN(:...ids)", { ids })
                  .groupBy("i.orderId")
                  .getRawMany<{
                      orderIdL: string;
                      lines: string;
                      quantity: string;
                  }>()
            : [];

        const sumById = new Map(sums.map((s) => [s.orderIdL, s]));

        const items = orders.map((o) => ({
            ...o,
            itemLines: Number(sumById.get(o.id)?.lines ?? 0),
            totalQuantity: Number(sumById.get(o.id)?.quantity),
        }));

        return {
            ...items,
            meta: { page, limit, total, totalPage: Math.ceil(total / limit) },
        };
    }

    // get order list only for type of gallery (few infomation)
    async getAndBuildOrderDetail(manager: EntityManager, orderId: string) {
        const order = await manager.findOne(Order, {
            where: { id: orderId },
            select: { items: true },
            order: { items: { variantId: "ASC" } },
        });

        if (!order) throw new NotFoundException("Order not found");

        return this.buildOrderResult(order);
    }

    // return simple result only for prepare
    buildOrderResult(order: Order) {
        return {
            id: order.id,
            orderCode: order.orderCode,
            orderStatus: order.orderStatus,
            paymentMethod: order.paymentMethod,
            paymentStatus: order.paymentStatus,
            subtotal: order.subtotal,
            discount: order.discount,
            shippingFee: order.shippingFee,
            total: order.total,
            shipping: {
                recipientName: order.shippingRecipientName,
                recipientPhone: order.shippingRecipientPhone,
                addressLine: order.shippingAddressLine,
                ward: order.shippingWard,
                province: order.shippingProvince,
            },
            customerNote: order.customerNote,
            createDate: order.createDate,
            items: order.items.map((i) => ({
                variantId: i.variantId,
                productName: i.productNameSnapshot,
                variantName: i.variantNameSnapshot,
                unitPrice: i.unitPrice,
                quantity: i.quantity,
                lineTotal: i.unitPrice * i.quantity,
            })),
            history: order.statusHistory.map((h) => ({
                toStatus: h.toStatus,
                reason: h.reason,
                createDate: h.createDate,
            })),
        };
    }
}
