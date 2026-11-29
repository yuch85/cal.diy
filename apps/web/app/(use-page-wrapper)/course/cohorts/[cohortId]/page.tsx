import { _generateMetadata } from "app/_utils";

import InstructorCohortView from "~/course/InstructorCohortView";

export const generateMetadata = async () => {
  return await _generateMetadata(
    () => "Course cohort",
    () => "Instructor console",
    undefined,
    undefined,
    "/course"
  );
};

export default async function Page({ params }: { params: Promise<{ cohortId: string }> }) {
  const { cohortId } = await params;
  const id = Number(cohortId);
  if (!Number.isInteger(id) || id <= 0) {
    return null;
  }
  return <InstructorCohortView cohortId={id} />;
}
