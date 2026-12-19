// A muted picture follows where its Playback's sound is (#644 ticket 11): rate nudges for small
// errors, one seek into buffered picture for a large one, and parking ahead when there is none.
// The renderer loads this module only when a picture follows a clock.
export {
  createPictureFollower as createFollower,
  followClock,
  type FollowedVideo,
} from "@avoid.quest/media/sync";
