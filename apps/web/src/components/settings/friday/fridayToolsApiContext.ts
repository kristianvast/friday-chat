import { createContext } from "react";

import { fridayToolsApi } from "../../../lib/fridayApi";

export const FRIDAY_TOOLS_API = {
  complex: fridayToolsApi("complex"),
  casual: fridayToolsApi("casual"),
};

export const FridayToolsApiContext = createContext(FRIDAY_TOOLS_API.complex);
