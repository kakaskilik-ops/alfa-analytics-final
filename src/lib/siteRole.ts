import { createContext, useContext } from "react";
export const SiteRoleContext = createContext<"owner" | "analyst">("owner");
export const useSiteRole = () => useContext(SiteRoleContext);
