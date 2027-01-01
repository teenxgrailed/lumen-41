import { PropsWithChildren } from "react";

import { PWARegister } from "@/components/pwa/PWARegister";
import { StaleDeploymentPrompt } from "@/components/pwa/StaleDeploymentPrompt";

import { CustomizationRuntime } from "./CustomizationRuntime";
import { MotionRuntime } from "./MotionRuntime";
import { RealtimeSyncProvider } from "./RealtimeSyncProvider";
import { SessionProvider } from "./SessionProvider";
import { SetupDraftSweep } from "./SetupDraftSweep";
import { TanstackQueryProvider } from "./TanstackQueryProvider";
import { ThemeProvider } from "./ThemeProvider";
import { WorkspaceProvider } from "./WorkspaceProvider";

export function Providers({ children }: PropsWithChildren) {
  return (
    <TanstackQueryProvider>
      <ThemeProvider enableSystem={true}>
        <CustomizationRuntime>
          <MotionRuntime>
            <SessionProvider>
              <SetupDraftSweep />
              <WorkspaceProvider>
                <RealtimeSyncProvider>
                  {children}
                  <PWARegister />
                  <StaleDeploymentPrompt />
                </RealtimeSyncProvider>
              </WorkspaceProvider>
            </SessionProvider>
          </MotionRuntime>
        </CustomizationRuntime>
      </ThemeProvider>
    </TanstackQueryProvider>
  );
}
