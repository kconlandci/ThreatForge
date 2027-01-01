// ============================================================
// ThreatForge — Purchase Hook
// Handles purchasing any product via RevenueCat
// ============================================================

import { useState, useCallback } from "react";
import {
  Purchases,
  PRODUCT_CATEGORY,
  PURCHASES_ERROR_CODE,
  type PurchasesStoreProduct,
} from "@revenuecat/purchases-capacitor";
import { ENTITLEMENT_ID, LIFETIME_PRODUCT_ID } from "../config/revenuecat";
import { setPremiumStatus } from "./usePremiumStatus";

export type PurchaseError =
  | "cancelled"
  | "already_owned"
  | "network"
  | "unavailable"
  | "unknown";

interface PurchaseResult {
  success: boolean;
  error?: PurchaseError;
}

/**
 * Load the real product from Google Play. The native plugin rejects a
 * hand-built product (it needs productCategory as well as identifier).
 *
 * Google Play looks subscriptions up by subscription ID alone, and returns
 * one product per base plan, identified as "subscriptionId:basePlanId".
 */
async function loadStoreProduct(
  productId: string
): Promise<PurchasesStoreProduct | undefined> {
  const { products } = await Purchases.getProducts({
    productIdentifiers: [productId.split(":")[0]],
    type:
      productId === LIFETIME_PRODUCT_ID
        ? PRODUCT_CATEGORY.NON_SUBSCRIPTION
        : PRODUCT_CATEGORY.SUBSCRIPTION,
  });
  return products.find((p) => p.identifier === productId);
}

interface UsePurchase {
  purchase: (productId: string) => Promise<PurchaseResult>;
  restore: () => Promise<PurchaseResult>;
  isPurchasing: boolean;
  isRestoring: boolean;
}

export function usePurchase(): UsePurchase {
  const [isPurchasing, setIsPurchasing] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);

  const purchase = useCallback(
    async (productId: string): Promise<PurchaseResult> => {
      setIsPurchasing(true);
      try {
        const product = await loadStoreProduct(productId);
        if (!product) {
          console.error(
            `[ThreatForge] Product not found in Google Play: ${productId}`
          );
          return { success: false, error: "unavailable" };
        }

        const { customerInfo } = await Purchases.purchaseStoreProduct({
          product,
        });

        const isPremium =
          customerInfo.entitlements.active[ENTITLEMENT_ID] !== undefined;

        if (isPremium) {
          await setPremiumStatus(true);
          return { success: true };
        }

        // Purchase went through but entitlement not active — shouldn't happen
        return { success: false, error: "unknown" };
      } catch (err: unknown) {
        // Safely check error properties — err could be null, a primitive, or an object
        if (err != null && typeof err === "object") {
          const error = err as Record<string, unknown>;

          if (
            error.userCancelled === true ||
            error.code === PURCHASES_ERROR_CODE.PURCHASE_CANCELLED_ERROR
          ) {
            return { success: false, error: "cancelled" };
          }
          if (
            error.code === PURCHASES_ERROR_CODE.PRODUCT_ALREADY_PURCHASED_ERROR
          ) {
            // The screen tells the user to tap Restore, which checks the
            // entitlement before it unlocks anything.
            return { success: false, error: "already_owned" };
          }
          if (
            error.code === PURCHASES_ERROR_CODE.NETWORK_ERROR ||
            error.code === PURCHASES_ERROR_CODE.OFFLINE_CONNECTION_ERROR
          ) {
            return { success: false, error: "network" };
          }
        }

        console.error("[ThreatForge] Purchase failed:", err);
        return { success: false, error: "unknown" };
      } finally {
        setIsPurchasing(false);
      }
    },
    []
  );

  const restore = useCallback(async (): Promise<PurchaseResult> => {
    setIsRestoring(true);
    try {
      const { customerInfo } = await Purchases.restorePurchases();
      const isPremium =
        customerInfo.entitlements.active[ENTITLEMENT_ID] !== undefined;

      if (isPremium) {
        await setPremiumStatus(true);
        return { success: true };
      }

      // No active entitlement — clear local premium cache (handles refunds)
      await setPremiumStatus(false);
      return { success: false, error: "unknown" };
    } catch (err) {
      console.error("[ThreatForge] Restore failed:", err);
      return { success: false, error: "network" };
    } finally {
      setIsRestoring(false);
    }
  }, []);

  return { purchase, restore, isPurchasing, isRestoring };
}
