import { PROJECT_ICON_COLORS } from "./projectIconColors";
import type { ProjectIconColor } from "@t3tools/contracts";
import { projectColorIndex, projectMonogram } from "@t3tools/shared/projectMonogram";

export interface ProjectIdentity {
  readonly monogram: string;
  readonly color: ProjectIconColor;
}

function projectColor(projectName: string): ProjectIconColor {
  return (
    PROJECT_ICON_COLORS[projectColorIndex(projectName, PROJECT_ICON_COLORS.length)]?.value ?? "blue"
  );
}

export function deriveProjectIdentity(projectName: string): ProjectIdentity {
  return {
    monogram: projectMonogram(projectName),
    color: projectColor(projectName),
  };
}
