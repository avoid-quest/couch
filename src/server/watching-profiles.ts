import { body, RequestError, type Asked } from "./catalog-request";
import { methodNotAllowed } from "./messages";
import type { Viewing, ViewingServices } from "./played";

async function editProfile(
  { request, authorize }: Asked,
  session: Viewing,
  id: string,
  edit?: string
) {
  if (request.method !== "POST") return methodNotAllowed("POST");
  const { name, expectedName, ...others } = await body(request);
  authorize();
  const changes = Object.keys(others);
  if (changes.length || (edit === "remove" && name !== undefined))
    throw new RequestError("Send only the watching profile change.");
  if (
    typeof expectedName !== "string" ||
    !expectedName ||
    expectedName.length > 60 ||
    /[\u0000-\u001f\u007f]/u.test(expectedName)
  )
    throw new RequestError("Reload watching profiles before editing.");
  if (edit === "remove")
    return Response.json({
      activeProfile: session.removeProfile(id, expectedName),
    });
  return Response.json({
    profile:
      edit === "rename"
        ? session.renameProfile(id, name, expectedName)
        : session.namePerson(id, name, expectedName),
  });
}

export async function answerProfiles(
  asked: Asked,
  { store, session }: ViewingServices
): Promise<Response | undefined> {
  const { request, pathname, authorize } = asked;
  if (pathname === "/api/profiles") {
    if (request.method === "GET")
      return Response.json({
        profiles: store.profiles(),
        activeProfile: session.state.activeProfile,
      });
    if (request.method !== "POST") return methodNotAllowed("GET, POST");
    const { name } = await body(request);
    authorize();
    return Response.json(
      { profile: session.createProfile(name) },
      { status: 201 }
    );
  }
  const { id, edit } =
    /^\/api\/profiles\/(?<id>[\w-]{1,80})\/(?<edit>rename|remove|person-name|select)$/u.exec(
      pathname
    )?.groups ?? {};
  if (!id) return;
  if (edit !== "select") return editProfile(asked, session, id, edit);
  if (request.method !== "POST") return methodNotAllowed("POST");
  return Response.json({ profile: session.selectProfile(id) });
}
