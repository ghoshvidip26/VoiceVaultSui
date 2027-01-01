import { requireUser } from "@/server/auth";
import { route } from "@/server/http";
import { library } from "@/server/voices";

export const GET = route(async (req) => ({ voices: await library(requireUser(req)) }));
