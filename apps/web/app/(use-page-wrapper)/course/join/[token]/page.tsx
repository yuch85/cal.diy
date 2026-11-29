import { _generateMetadata } from "app/_utils";

import ParticipantJoinView from "~/course/ParticipantJoinView";

export const generateMetadata = async () => {
  return await _generateMetadata(
    () => "Course calendar",
    () => "Your personal course calendar",
    undefined,
    undefined,
    "/course/join"
  );
};

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <ParticipantJoinView token={token} />;
}
