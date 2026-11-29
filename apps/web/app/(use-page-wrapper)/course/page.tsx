import { _generateMetadata } from "app/_utils";

import CourseIndexView from "~/course/CourseIndexView";

export const generateMetadata = async () => {
  return await _generateMetadata(
    () => "Course calendar",
    () => "Your cohorts",
    undefined,
    undefined,
    "/course"
  );
};

export default function Page() {
  return <CourseIndexView />;
}
