import React from "react";

export const SettingsControlContext = React.createContext<{
  labelId: string;
  descriptionId?: string;
} | null>(null);
