# Test cases

## Удаление товара

| Field | Value |
| --- | --- |
| Suite | shop / Cart |
| Source | tests/shop/cart.spec.ts:6:3 |

### Steps

| # | Action | Expected result |
| --- | --- | --- |
| 1 | Открыть корзину |  |
| 2 | Удалить товар | В корзине один товар |
| 2.1 | Подтвердить | Ошибки нет |
| 2 |  | Корзина пуста |
