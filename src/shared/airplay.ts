export type AirPlayAvailability = "unsupported" | "unavailable" | "available";
type AirPlayStatus =
  | "unsupported"
  | "unavailable"
  | "off"
  | "waiting"
  | "starting"
  | "ready"
  | "receiving"
  | "error";
export type AirPlayState = {
  enabled: boolean;
  status: AirPlayStatus;
  error: string | null;
  name: string;
  code: string;
  askCode: boolean;
  sender: string | null;
};
