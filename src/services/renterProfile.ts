import type { User } from "@supabase/supabase-js";
import { supabase } from "../lib/supabase";
export interface RenterContact {
  fullName: string;
  phone: string;
  email: string;
  businessName: string;
  customerType: "business" | "individual";
}
export async function loadContact(
  user: User,
): Promise<{ contact: RenterContact; available: boolean }> {
  const fallback =
    typeof user.user_metadata?.full_name === "string"
      ? user.user_metadata.full_name
      : "";
  const { data, error } = await supabase
    .rpc("get_my_renter_profile")
    .abortSignal(AbortSignal.timeout(6000));
  const businessName = data?.businessName || "";
  return {
    available: !error,
    contact: {
      fullName: data?.fullName || fallback,
      phone: data?.phone || "",
      email: user.email || "",
      businessName,
      customerType: businessName ? "business" : "individual",
    },
  };
}
