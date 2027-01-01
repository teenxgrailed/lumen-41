"use client";

import {
  PropsWithChildren,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { usePathname } from "next/navigation";

import { useQueryClient } from "@tanstack/react-query";

import { useAppSession } from "@/components/providers/app-session-context";

import { scopeWorkspaceRequest } from "@/lib/workspaces/client-request-scope";

import { useCalendarStore } from "@/store/calendar";
import { useProjectStore } from "@/store/project";
import { useTaskStore } from "@/store/task";

import {
  loadWorkspaceStores,
  reportWorkspaceBootstrapFailure,
} from "./workspace-bootstrap";

const ACTIVE_WORKSPACE_STORAGE_KEY = "needt-active-workspace-id";

export type WorkspaceRole = "OWNER" | "EDITOR" | "VIEWER";
export type WorkspaceKind = "PERSONAL" | "SHARED";

export interface WorkspaceMembership {
  role: WorkspaceRole;
  workspace: {
    id: string;
    name: string;
    kind: WorkspaceKind;
    createdAt: string;
  };
}

interface WorkspaceContextValue {
  /** The first load is over: requests carry the workspace from here on. */
  ready: boolean;
  activeWorkspace: WorkspaceMembership | null;
  isLoading: boolean;
  selectWorkspace: (workspaceId: string) => Promise<void>;
  workspaces: WorkspaceMembership[];
  refreshWorkspaces: () => Promise<WorkspaceMembership[]>;
}

/* Pages for somebody with no account. They ask nothing in a workspace's name,
   so they are in the server's HTML: waiting for the session kept them blank
   until every script had loaded (6.5 s on a mid-range phone on slow 4G). A
   part of such a page that does need the workspace sits in <WhenReady>. */
const VISITOR_PATHS = ["/start", "/auth/signin"];

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function resetWorkspaceStores() {
  useTaskStore.setState({
    tasks: [],
    tags: [],
    loading: false,
    error: null,
  });
  useCalendarStore.setState({
    feeds: [],
    events: [],
    isLoading: false,
    error: undefined,
  });
  useProjectStore.setState({
    projects: [],
    activeProject: null,
    loading: false,
    error: null,
  });
}

export function WorkspaceProvider({ children }: PropsWithChildren) {
  const queryClient = useQueryClient();
  const { status } = useAppSession();
  const [workspaces, setWorkspaces] = useState<WorkspaceMembership[]>([]);
  const [activeWorkspaceId, setActiveWorkspaceId] = useState<string | null>(
    null
  );
  const [isLoading, setIsLoading] = useState(true);
  /* The screens wait for the first load only. Signing in on a page that is
     already open (the onboarding) loads again, and taking its children away
     then would start them over and lose what was typed. */
  const [ready, setReady] = useState(false);
  if (!isLoading && !ready) setReady(true);
  const pathname = usePathname();
  const shown = ready || VISITOR_PATHS.includes(pathname ?? "");
  const activeWorkspaceIdRef = useRef<string | null>(null);
  const previousWorkspaceIdRef = useRef<string | null>(null);
  const screensWereUp = useRef(false);

  const refreshWorkspaces = useCallback(async (): Promise<
    WorkspaceMembership[]
  > => {
    if (status === "loading") return [];
    if (status !== "authenticated") {
      setWorkspaces([]);
      setActiveWorkspaceId(null);
      setIsLoading(false);
      return [];
    }

    setIsLoading(true);
    try {
      const response = await fetch("/api/workspaces", { cache: "no-store" });
      if (!response.ok) throw new Error("Could not load workspaces.");
      const data = (await response.json()) as {
        workspaces?: WorkspaceMembership[];
      };
      const memberships = data.workspaces ?? [];
      const storedWorkspaceId = localStorage.getItem(
        ACTIVE_WORKSPACE_STORAGE_KEY
      );
      const active =
        memberships.find(
          (membership) => membership.workspace.id === storedWorkspaceId
        ) ??
        memberships.find(
          (membership) => membership.workspace.kind === "PERSONAL"
        ) ??
        memberships[0];

      setWorkspaces(memberships);
      setActiveWorkspaceId(active?.workspace.id ?? null);
      return memberships;
    } finally {
      setIsLoading(false);
    }
  }, [status]);

  useEffect(() => {
    void refreshWorkspaces().catch(reportWorkspaceBootstrapFailure);
  }, [refreshWorkspaces]);

  useLayoutEffect(() => {
    activeWorkspaceIdRef.current = activeWorkspaceId;
    if (!activeWorkspaceId) return;
    localStorage.setItem(ACTIVE_WORKSPACE_STORAGE_KEY, activeWorkspaceId);
  }, [activeWorkspaceId]);

  useEffect(() => {
    if (!activeWorkspaceId) return;
    if (previousWorkspaceIdRef.current === activeWorkspaceId) return;

    const isFirstResolve = previousWorkspaceIdRef.current === null;
    previousWorkspaceIdRef.current = activeWorkspaceId;
    if (isFirstResolve) {
      // First resolve after a hard load: queries that mounted before the
      // workspace was known must refetch in its scope. clear() would orphan
      // their observers (they stay pending forever — v3 screens sat on the
      // skeleton); resetQueries() drops the data and refetches what is mounted.
      // Screens that appeared together with the workspace asked in its scope
      // already: resetting them sent every request of a page load twice.
      if (screensWereUp.current) void queryClient.resetQueries();
    } else {
      queryClient.clear();
    }
    resetWorkspaceStores();
    useTaskStore.setState({ loading: true });
    useProjectStore.setState({ loading: true });
    const workspaceId = activeWorkspaceId;
    void loadWorkspaceStores()
      .then(({ projects, tags, tasks }) => {
        if (activeWorkspaceIdRef.current !== workspaceId) return;
        useTaskStore.setState({ tasks, tags, loading: false, error: null });
        useProjectStore.setState({
          projects,
          activeProject: null,
          loading: false,
          error: null,
        });
      })
      .catch((error) => {
        if (activeWorkspaceIdRef.current !== workspaceId) return;
        useTaskStore.setState({ loading: false, error: error as Error });
        useProjectStore.setState({ loading: false, error: error as Error });
        void reportWorkspaceBootstrapFailure(error);
      });
  }, [activeWorkspaceId, queryClient]);

  // After the effect above, which has to see the answer before this commit.
  useEffect(() => {
    screensWereUp.current = shown;
  }, [shown]);

  useLayoutEffect(() => {
    const originalFetch = window.fetch;
    window.fetch = (input, init) => {
      const workspaceId = activeWorkspaceIdRef.current;
      if (!workspaceId) return originalFetch(input, init);
      const [scopedInput, scopedInit] = scopeWorkspaceRequest(
        input,
        init,
        workspaceId
      );
      return originalFetch(scopedInput, scopedInit);
    };
    return () => {
      window.fetch = originalFetch;
    };
  }, []);

  const selectWorkspace = useCallback(
    async (workspaceId: string) => {
      if (workspaceId === activeWorkspaceId) return;
      const memberships = workspaces.some(
        (membership) => membership.workspace.id === workspaceId
      )
        ? workspaces
        : await refreshWorkspaces();
      if (
        !memberships.some(
          (membership) => membership.workspace.id === workspaceId
        )
      ) {
        throw new Error("This workspace is no longer available.");
      }

      await queryClient.cancelQueries();
      queryClient.clear();
      resetWorkspaceStores();
      setActiveWorkspaceId(workspaceId);
    },
    [activeWorkspaceId, queryClient, refreshWorkspaces, workspaces]
  );

  const activeWorkspace =
    workspaces.find(
      (membership) => membership.workspace.id === activeWorkspaceId
    ) ?? null;
  const value = useMemo(
    () => ({
      ready,
      activeWorkspace,
      isLoading,
      selectWorkspace,
      workspaces,
      refreshWorkspaces,
    }),
    [
      ready,
      activeWorkspace,
      isLoading,
      refreshWorkspaces,
      selectWorkspace,
      workspaces,
    ]
  );

  return (
    <WorkspaceContext.Provider value={value}>
      {shown ? children : null}
    </WorkspaceContext.Provider>
  );
}

export function useWorkspace() {
  const context = useContext(WorkspaceContext);
  if (!context) {
    throw new Error("useWorkspace must be used within WorkspaceProvider.");
  }
  return context;
}

/** Waits for the workspace on a page that is shown before it is known. */
export function WhenReady({ children }: PropsWithChildren) {
  return useWorkspace().ready ? children : null;
}
