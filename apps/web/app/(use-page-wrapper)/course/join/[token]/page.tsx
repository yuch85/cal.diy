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
  return (
    <>
      <ParticipantJoinView token={token} />
      {/* Rendered on the server, so it is also there for a reader without JavaScript. */}
      <p style={{ textAlign: "center", fontSize: 13, margin: "16px 0" }}>
        Using an assistant? Give it this page&apos;s link, or its{" "}
        <a href={`/course/join/${encodeURIComponent(token)}/agent.md`}>instructions for agents</a>, and it can
        fill in your availability for you.
      </p>
    </>
  );
}
