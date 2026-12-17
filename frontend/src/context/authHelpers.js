import { createContext } from "react";

export const AuthContext = createContext(null);

export function getDashboardPath(role) {
  switch (role) {
    case "donor":
      return "/donor";
    case "ngo":
      return "/ngo";
    case "admin":
      return "/admin";
    case "volunteer":
      return "/volunteer";
    default:
      return "/login";
  }
}
