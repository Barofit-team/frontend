import { Redirect } from 'expo-router';

// Existing links return to details; preparation now starts from its sheet.
export default function ExerciseGuides() {
  return <Redirect href="/today-routine" />;
}
