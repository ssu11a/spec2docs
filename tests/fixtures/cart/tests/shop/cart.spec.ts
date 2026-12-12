import { test, expect } from '@playwright/test';

throw new Error('Tests must never execute');

test.describe('Cart', () => {
  test('Удаление товара', async () => {
    await test.step('Открыть корзину', async () => {});
    await test.step('Удалить товар', async () => {
      expect(1, 'В корзине один товар').toBe(1);
      expect(true).toBeTruthy();
      await test.step('Подтвердить', async () => {
        expect.soft(false, { message: 'Ошибки нет' }).not.toBeTruthy();
      });
      await expect.poll(() => 0, { message: 'Корзина пуста' }).toBe(0);
    });
  });
});
