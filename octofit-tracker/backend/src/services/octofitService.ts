import { Activity, Team, User, Workout } from '../models/index.js';
import { Types } from 'mongoose';

function httpError(status: number, message: string) {
  return Object.assign(new Error(message), { status });
}

function asRecord(input: unknown): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw httpError(400, 'Request body must be an object');
  }
  return input as Record<string, unknown>;
}

function isObjectId(value: unknown): value is string {
  return typeof value === 'string' && Types.ObjectId.isValid(value);
}

export async function listActivities() {
  return Activity.find().lean();
}

export async function createActivity(_input: unknown) {
  const input = asRecord(_input);
  const { userId, teamId, type, minutes } = input;

  if (!isObjectId(userId) || !isObjectId(teamId)) {
    throw httpError(400, 'A valid userId and teamId are required');
  }
  if (typeof type !== 'string' || !type.trim()) {
    throw httpError(400, 'Activity type is required');
  }
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes < 1) {
    throw httpError(400, 'Minutes must be a positive number');
  }

  const [user, team] = await Promise.all([
    User.findById(userId).select('_id').lean(),
    Team.findById(teamId).select('_id').lean(),
  ]);
  if (!user || !team) {
    throw httpError(404, 'User or team not found');
  }

  return Activity.create({
    user: userId,
    team: teamId,
    type: type.trim(),
    minutes,
    points: minutes,
    occurredAt: new Date(),
  });
}

export async function listTeams() {
  return Team.find().lean();
}

export async function createTeam(_input: unknown) {
  const input = asRecord(_input);
  const name = input.name;
  const mascot = input.mascot;
  const members = input.members === undefined ? [] : input.members;

  if (typeof name !== 'string' || !name.trim()) {
    throw httpError(400, 'Team name is required');
  }
  if (typeof mascot !== 'string' || !mascot.trim()) {
    throw httpError(400, 'Team mascot is required');
  }
  if (!Array.isArray(members) || members.some((member) => !isObjectId(member))) {
    throw httpError(400, 'Team members must contain valid user IDs');
  }

  const memberUsers = await User.find({ _id: { $in: members } }).select('_id').lean();
  if (memberUsers.length !== members.length) {
    throw httpError(404, 'One or more team members were not found');
  }

  return Team.create({
    name: name.trim(),
    mascot: mascot.trim(),
    members,
  });
}

export async function getLeaderboard() {
  const teams = await Team.find().lean();
  const entries = await Promise.all(
    teams.map(async (team) => {
      const totals = await Activity.aggregate<{ _id: null; totalPoints: number }>([
        { $match: { team: team._id } },
        { $group: { _id: null, totalPoints: { $sum: '$points' } } },
      ]);
      return {
        teamName: team.name,
        totalPoints: totals[0]?.totalPoints ?? 0,
      };
    }),
  );

  return entries
    .filter((entry) => entry.totalPoints > 0)
    .sort((left, right) => right.totalPoints - left.totalPoints || left.teamName.localeCompare(right.teamName))
    .map((entry, index) => ({ ...entry, rank: index + 1 }));
}

export async function suggestWorkouts(_userEmail: string) {
  const email = decodeURIComponent(_userEmail).trim().toLowerCase();
  if (!email) {
    throw httpError(400, 'A user email is required');
  }

  const user = await User.findOne({ email }).lean();
  if (!user) {
    throw httpError(404, 'User not found');
  }

  const recentActivity = await Activity.findOne({ user: user._id }).sort({ occurredAt: -1 }).lean();
  const activityFocus = recentActivity?.type
    ? recentActivity.type.toLowerCase() === 'strength'
      ? 'strength'
      : ['run', 'cycle'].includes(recentActivity.type.toLowerCase())
        ? 'endurance'
        : recentActivity.type.toLowerCase()
    : null;
  const goalFocus = typeof user.fitnessGoal === 'string' ? user.fitnessGoal.toLowerCase() : null;
  const preferredFocuses = [activityFocus, goalFocus].filter((focus): focus is string => Boolean(focus));

  const workouts = await Workout.find().lean();
  const workout = preferredFocuses
    .map((focus) => workouts.find((candidate) => candidate.focus.toLowerCase() === focus))
    .find((candidate) => candidate !== undefined) ?? workouts[0];

  if (!workout) {
    return [];
  }

  const reason = recentActivity
    ? `Recommended for your recent ${recentActivity.type} activity and ${goalFocus ?? 'fitness'} goal.`
    : `Recommended to support your ${goalFocus ?? 'fitness'} goal.`;

  return [{ ...workout, reason }];
}

export { User };
