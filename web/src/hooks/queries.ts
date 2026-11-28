import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api } from "../api/client";
import type { Job, JobKind, ParamValue, QuestionsMap } from "../api/types";

/** The name every dataset kind uses unless the user picks another one. */
export const DEFAULT_NAME = "default";

export const keys = {
  meta: ["meta"] as const,
  datasets: ["datasets"] as const,
  datasetSummaries: ["datasets", "summary"] as const,
  questions: (set: string) => ["questions", set] as const,
  data: (dataset: string) => ["data", dataset] as const,
  jobs: ["jobs"] as const,
  job: (id: string) => ["jobs", id] as const,
  models: ["models"] as const,
  activeModel: ["models", "active"] as const,
  cases: (set: string) => ["cases", set] as const,
};

const ACTIVE = ["queued", "running"];

export const isActive = (job: Pick<Job, "status">) => ACTIVE.includes(job.status);

export function useMeta() {
  return useQuery({ queryKey: keys.meta, queryFn: api.meta, staleTime: Infinity });
}

/** Dataset names per kind, for the name pickers. */
export function useDatasetNames() {
  return useQuery({ queryKey: keys.datasets, queryFn: api.datasets });
}

/** The counts of every labelled dataset, for the dataset cards (one request for all). */
export function useDatasetSummaries() {
  return useQuery({ queryKey: keys.datasetSummaries, queryFn: api.datasetSummaries });
}

export function useQuestions(set: string) {
  return useQuery({ queryKey: keys.questions(set), queryFn: () => api.questions(set), retry: false });
}

export function useSaveQuestions(set: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (questions: QuestionsMap) => api.saveQuestions(set, questions),
    onSuccess: (data) => {
      client.setQueryData(keys.questions(set), data);
      client.invalidateQueries({ queryKey: keys.datasets });
    },
  });
}

export function useDataSummary(dataset: string) {
  return useQuery({
    queryKey: keys.data(dataset),
    queryFn: () => api.data(dataset),
    enabled: !!dataset,
  });
}

/** Job history; polls while any job is active so badges and warnings stay current. */
export function useJobs() {
  return useQuery({
    queryKey: keys.jobs,
    queryFn: api.jobs,
    refetchInterval: (query) => (query.state.data?.some(isActive) ? 3000 : 15000),
  });
}

/** Training runs only, newest first; shares the job history query and its polling. */
export function useTrainJobs() {
  return useQuery({
    queryKey: keys.jobs,
    queryFn: api.jobs,
    select: (jobs: Job[]) => jobs.filter((job) => job.kind === "train"),
    refetchInterval: (query) => (query.state.data?.some(isActive) ? 3000 : 15000),
  });
}

export function useRunningJob(kind: JobKind): Job | undefined {
  const jobs = useJobs();
  return jobs.data?.find((job) => job.kind === kind && isActive(job));
}

export function useJob(id: string | null) {
  return useQuery({
    queryKey: keys.job(id ?? ""),
    queryFn: () => api.job(id as string),
    enabled: !!id,
  });
}

export function useStartJob(kind: JobKind) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (params: Record<string, ParamValue>) => api.startJob(kind, params),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.jobs }),
  });
}

export function useCancelJob() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api.cancelJob(id),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.jobs }),
  });
}

export function useModels() {
  return useQuery({ queryKey: keys.models, queryFn: api.models });
}

export function useActiveModel() {
  return useQuery({ queryKey: keys.activeModel, queryFn: api.activeModel });
}

export function useLoadModel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (folder: string) => api.loadModel(folder),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.models }),
  });
}

export function useDeleteModel() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.deleteModel(name),
    onSuccess: () => client.invalidateQueries({ queryKey: keys.models }),
  });
}

export function useDecide() {
  return useMutation({
    mutationFn: ({ state, questions }: { state: unknown; questions: QuestionsMap }) =>
      api.decide(state, questions),
  });
}

export function useCases(set: string) {
  return useQuery({ queryKey: keys.cases(set), queryFn: () => api.cases(set), enabled: !!set });
}

export function usePutCase(set: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ name, id, state }: { name: string; id: string | null; state: unknown }) =>
      api.putCase(set, name, { id, state }),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: keys.cases(set) });
      client.invalidateQueries({ queryKey: keys.datasets });
    },
  });
}

export function useDeleteCase(set: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (name: string) => api.deleteCase(set, name),
    onSuccess: () => {
      client.invalidateQueries({ queryKey: keys.cases(set) });
      client.invalidateQueries({ queryKey: keys.datasets });
    },
  });
}

export function useEvaluate() {
  return useMutation({
    mutationFn: ({
      casesSet,
      questionSet,
      caseNames,
    }: {
      casesSet: string;
      questionSet: string;
      caseNames?: string[];
    }) => api.evaluate(casesSet, questionSet, caseNames),
  });
}
