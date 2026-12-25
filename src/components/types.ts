export type Project = {
  id: string;
  code: string;
  name: string;
  description?: string | null;
  status: string;
  startDate?: string | null;
  dueDate?: string | null;
  budget?: number | string | null;
  _count?: { tasks: number; members: number; milestones?: number };
};

export type Employee = {
  id: string;
  employeeCode: string;
  jobTitle?: string | null;
  employmentStatus?: string;
  department?: { id: string; name: string } | null;
  user?: { id: string; name: string; email: string; status?: string };
};

export type Task = {
  id: string;
  title: string;
  description?: string | null;
  status: string;
  priority: string;
  projectId: string;
  project?: { id: string; name: string; code: string };
  assigneeId?: string | null;
  assignee?: { id: string; name: string } | null;
  dueDate?: string | null;
};
